import os from "os";
import path from "path";
import crypto from "crypto";
import type { Readable, Writable } from "stream";

import "colors";
import sox from "sox";
import mime from "mime";
import axios from "axios";
import fs from "fs-extra";
import { v1 as uuid } from "uuid";
import { format as dateFormat } from "date-fns";
import CRC32 from "crc-32";
import randomstring from "randomstring";
import _ from "lodash";
import { CronJob } from "cron";

import HTTP_STATUS_CODE from "./http-status-codes.ts";
import type { ICronConfig, INetworkInterface } from "./interfaces/index.ts";

/** 自动 ID 映射表 */
const autoIdMap = new Map<string, number>();

// ============================================================================
// 预编译正则表达式，提升性能
// ============================================================================

/** 正则表达式模式 */
const REGEX_PATTERNS = {
  IPV4: /^((2[0-4]\d|25[0-5]|[01]?\d\d?)\.){3}(2[0-4]\d|25[0-5]|[01]?\d\d?)$/,
  IPV6: /\s*((([0-9A-Fa-f]{1,4}:){7}([0-9A-Fa-f]{1,4}|:))|(([0-9A-Fa-f]{1,4}:){6}(:[0-9A-Fa-f]{1,4}|((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})|:))|(([0-9A-Fa-f]{1,4}:){5}(((:[0-9A-Fa-f]{1,4}){1,2})|:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})|:))|(([0-9A-Fa-f]{1,4}:){4}(((:[0-9A-Fa-f]{1,4}){1,3})|((:[0-9A-Fa-f]{1,4})?:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9A-Fa-f]{1,4}:){3}(((:[0-9A-Fa-f]{1,4}){1,4})|((:[0-9A-Fa-f]{1,4}){0,2}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9A-Fa-f]{1,4}:){2}(((:[0-9A-Fa-f]{1,4}){1,5})|((:[0-9A-Fa-f]{1,4}){0,3}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9A-Fa-f]{1,4}:){1}(((:[0-9A-Fa-f]{1,4}){1,6})|((:[0-9A-Fa-f]{1,4}){0,4}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(:(((:[0-9A-Fa-f]{1,4}){1,7})|((:[0-9A-Fa-f]{1,4}){0,5}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:)))(%.+)?\s*/,
  URL: /^(http|https)/,
  SRC: /^\/[^\s]+\.[0-9a-zA-Z]+(\?[^\s]+)?$/,
  BASE64: /^[a-zA-Z0-9\/\+]+(=?)+$/,
  BASE64_DATA: /^data:/,
  BASE64_DATA_FORMAT: /^data:(.+);base64,/,
  DATA_STRING: /^(base64|json):/,
  UNIX_TIMESTAMP: /^[0-9]{10}$/,
  TIMESTAMP: /^[0-9]{13}$/,
  EMAIL: /^([a-zA-Z0-9]+[_|\_|\.]?)*[a-zA-Z0-9]+@([a-zA-Z0-9]+[_|\_|\.]?)*[a-zA-Z0-9]+\.[a-zA-Z]{2,3}$/,
};

// ============================================================================
// 工具函数对象
// ============================================================================

const util = {
  /**
   * 检查是否为二维数组
   * 
   * @param value - 要检查的值
   * @returns 是否为二维数组
   */
  is2DArrays(value: unknown): boolean {
    return (
      _.isArray(value) &&
      (!value[0] || (_.isArray(value[0]) && _.isArray(value[value.length - 1])))
    );
  },

  /**
   * 生成 UUID
   * 
   * @param separator - 是否包含分隔符
   * @returns UUID 字符串
   */
  uuid: (separator = true): string => (separator ? uuid() : uuid().replace(/\-/g, "")),

  /**
   * 生成自动递增 ID
   * 
   * @param prefix - ID 前缀
   * @returns 自动递增 ID
   */
  autoId: (prefix = ""): string => {
    let index = autoIdMap.get(prefix);
    if (index !== undefined && index > 999999) index = 0; // 超过最大数字则重置为0
    const newIndex = (index || 0) + 1;
    autoIdMap.set(prefix, newIndex);
    return `${prefix}${newIndex}`;
  },

  /**
   * 安全解析 JSON
   * 
   * @param value - JSON 字符串
   * @returns 解析结果，失败返回 null
   */
  ignoreJSONParse(value: string): unknown {
    const result = _.attempt(() => JSON.parse(value));
    if (_.isError(result)) return null;
    return result;
  },

  /**
   * 生成随机字符串
   * 
   * @param options - 随机字符串选项
   * @returns 随机字符串
   */
  generateRandomString(options: randomstring.GenerateOptions | number): string {
    return randomstring.generate(options);
  },

  /**
   * 获取响应的 Content-Type
   * 
   * @param value - 响应对象
   * @returns Content-Type 值
   */
  getResponseContentType(value: { headers?: Record<string, string> }): string | null {
    return value.headers
      ? value.headers["content-type"] || value.headers["Content-Type"]
      : null;
  },

  /**
   * MIME 类型转换为扩展名
   * 
   * @param value - MIME 类型
   * @returns 文件扩展名
   */
  mimeToExtension(value: string): string | null {
    const extension = mime.getExtension(value);
    if (extension === "mpga") return "mp3";
    return extension;
  },

  /**
   * 从 URL 提取扩展名
   * 
   * @param value - URL 字符串
   * @returns 文件扩展名
   */
  extractURLExtension(value: string): string {
    const extname = path.extname(new URL(value).pathname);
    return extname.substring(1).toLowerCase();
  },

  /**
   * 创建定时任务
   * 
   * @param cronPatterns - Cron 表达式
   * @param callback - 回调函数
   * @returns CronJob 实例
   */
  createCronJob(cronPatterns: string | Date, callback?: () => void): CronJob {
    if (!_.isFunction(callback))
      throw new Error("callback must be a Function");
    return new CronJob(
      cronPatterns,
      () => callback(),
      null,
      false,
      "Asia/Shanghai"
    );
  },

  /**
   * 获取日期字符串
   * 
   * @param format - 日期格式
   * @param date - 日期对象
   * @returns 格式化后的日期字符串
   */
  getDateString(format = "yyyy-MM-dd", date: Date | number = new Date()): string {
    return dateFormat(date, format);
  },

  /**
   * 获取 IPv4 地址列表
   * 
   * @returns IPv4 地址数组
   */
  getIPAddressesByIPv4(): string[] {
    const interfaces = os.networkInterfaces();
    const addresses: string[] = [];
    for (const name in interfaces) {
      const networks = interfaces[name];
      if (!networks) continue;
      const results = networks.filter(
        (network) =>
          network.family === "IPv4" &&
          network.address !== "127.0.0.1" &&
          !network.internal
      );
      if (results[0]?.address) addresses.push(results[0].address);
    }
    return addresses;
  },

  /**
   * 获取 IPv4 对应的 MAC 地址列表
   * 
   * @returns MAC 地址数组
   */
  getMACAddressesByIPv4(): string[] {
    const interfaces = os.networkInterfaces();
    const addresses: string[] = [];
    for (const name in interfaces) {
      const networks = interfaces[name];
      if (!networks) continue;
      const results = networks.filter(
        (network) =>
          network.family === "IPv4" &&
          network.address !== "127.0.0.1" &&
          !network.internal
      );
      if (results[0]?.mac) addresses.push(results[0].mac);
    }
    return addresses;
  },

  /**
   * 生成 SSE 数据
   * 
   * @param event - 事件名称
   * @param data - 数据内容
   * @param retry - 重试时间
   * @returns SSE 格式字符串
   */
  generateSSEData(event?: string, data?: string, retry?: number): string {
    return `event: ${event || "message"}\ndata: ${(data || "")
      .replace(/\n/g, "\\n")
      .replace(/\s/g, "\\s")}\nretry: ${retry || 3000}\n\n`;
  },

  /**
   * 构建 Base64 数据 URL
   * 
   * @param type - MIME 类型
   * @param ext - 文件扩展名
   * @param buffer - 文件缓冲区
   * @returns Base64 数据 URL
   */
  buildDataBASE64(type: string, ext: string, buffer: Buffer): string {
    return `data:${type}/${ext.replace("jpg", "jpeg")};base64,${buffer.toString(
      "base64"
    )}`;
  },

  /**
   * 检查是否为 Linux 系统
   * 
   * @returns 是否为 Linux
   */
  isLinux(): boolean {
    return os.platform() !== "win32";
  },

  /**
   * 检查是否为 IP 地址
   * 
   * @param value - 要检查的值
   * @returns 是否为 IP 地址
   */
  isIPAddress(value: unknown): boolean {
    return (
      _.isString(value) &&
      (REGEX_PATTERNS.IPV4.test(value) || REGEX_PATTERNS.IPV6.test(value))
    );
  },

  /**
   * 检查是否为有效端口
   * 
   * @param value - 要检查的值
   * @returns 是否为有效端口
   */
  isPort(value: unknown): boolean {
    return _.isNumber(value) && value > 0 && value < 65536;
  },

  /**
   * 检查是否为可读流
   * 
   * @param value - 要检查的值
   * @returns 是否为可读流
   */
  isReadStream(value: unknown): boolean {
    return (
      value !== null &&
      typeof value === "object" &&
      (value instanceof Readable || "readable" in value || (value as Readable).readable !== undefined)
    );
  },

  /**
   * 检查是否为可写流
   * 
   * @param value - 要检查的值
   * @returns 是否为可写流
   */
  isWriteStream(value: unknown): boolean {
    return (
      value !== null &&
      typeof value === "object" &&
      (value instanceof Writable || "writable" in value || (value as Writable).writable !== undefined)
    );
  },

  /**
   * 检查是否为 HTTP 状态码
   * 
   * @param value - 要检查的值
   * @returns 是否为 HTTP 状态码
   */
  isHttpStatusCode(value: unknown): boolean {
    return _.isNumber(value) && Object.values(HTTP_STATUS_CODE).includes(value);
  },

  /**
   * 检查是否为 URL
   * 
   * @param value - 要检查的值
   * @returns 是否为 URL
   */
  isURL(value: unknown): boolean {
    return !_.isUndefined(value) && _.isString(value) && REGEX_PATTERNS.URL.test(value);
  },

  /**
   * 检查是否为 Src 路径
   * 
   * @param value - 要检查的值
   * @returns 是否为 Src 路径
   */
  isSrc(value: unknown): boolean {
    return !_.isUndefined(value) && _.isString(value) && REGEX_PATTERNS.SRC.test(value);
  },

  /**
   * 检查是否为 Base64 字符串
   * 
   * @param value - 要检查的值
   * @returns 是否为 Base64
   */
  isBASE64(value: unknown): boolean {
    return !_.isUndefined(value) && _.isString(value) && REGEX_PATTERNS.BASE64.test(value);
  },

  /**
   * 检查是否为 Base64 数据 URL
   * 
   * @param value - 要检查的值
   * @returns 是否为 Base64 数据 URL
   */
  isBASE64Data(value: unknown): boolean {
    return _.isString(value) && REGEX_PATTERNS.BASE64_DATA.test(value);
  },

  /**
   * 提取 Base64 数据格式
   * 
   * @param value - Base64 数据 URL
   * @returns MIME 类型
   */
  extractBASE64DataFormat(value: string): string | null {
    const match = value.trim().match(REGEX_PATTERNS.BASE64_DATA_FORMAT);
    if (!match) return null;
    return match[1];
  },

  /**
   * 移除 Base64 数据头
   * 
   * @param value - Base64 数据 URL
   * @returns 纯 Base64 字符串
   */
  removeBASE64DataHeader(value: string): string {
    return value.replace(REGEX_PATTERNS.BASE64_DATA_FORMAT, "");
  },

  /**
   * 检查是否为数据字符串
   * 
   * @param value - 要检查的值
   * @returns 是否为数据字符串
   */
  isDataString(value: unknown): boolean {
    return _.isString(value) && REGEX_PATTERNS.DATA_STRING.test(value);
  },

  /**
   * 检查是否为数字字符串
   * 
   * @param value - 要检查的值
   * @returns 是否为数字字符串
   */
  isStringNumber(value: unknown): boolean {
    return _.isFinite(Number(value));
  },

  /**
   * 检查是否为 Unix 时间戳（10位）
   * 
   * @param value - 要检查的值
   * @returns 是否为 Unix 时间戳
   */
  isUnixTimestamp(value: unknown): boolean {
    return REGEX_PATTERNS.UNIX_TIMESTAMP.test(`${value}`);
  },

  /**
   * 检查是否为毫秒时间戳（13位）
   * 
   * @param value - 要检查的值
   * @returns 是否为毫秒时间戳
   */
  isTimestamp(value: unknown): boolean {
    return REGEX_PATTERNS.TIMESTAMP.test(`${value}`);
  },

  /**
   * 检查是否为邮箱地址
   * 
   * @param value - 要检查的值
   * @returns 是否为邮箱地址
   */
  isEmail(value: unknown): boolean {
    return _.isString(value) && REGEX_PATTERNS.EMAIL.test(value);
  },

  /**
   * 检查是否为异步函数
   * 
   * @param value - 要检查的值
   * @returns 是否为异步函数
   */
  isAsyncFunction(value: unknown): boolean {
    return Object.prototype.toString.call(value) === "[object AsyncFunction]";
  },

  /**
   * 检查文件是否为 APNG 格式
   * 
   * @param filePath - 文件路径
   * @returns 是否为 APNG
   */
  async isAPNG(filePath: string): Promise<boolean> {
    let head: Buffer | undefined;
    const readStream = fs.createReadStream(filePath, { start: 37, end: 40 });
    const readPromise = new Promise<void>((resolve, reject) => {
      readStream.once("end", () => resolve());
      readStream.once("error", reject);
    });
    readStream.once("data", (data: Buffer) => (head = data));
    await readPromise;
    return head ? head.compare(Buffer.from([0x61, 0x63, 0x54, 0x4c])) === 0 : false;
  },

  /**
   * 获取当前 Unix 时间戳
   * 
   * @returns Unix 时间戳（秒）
   */
  unixTimestamp(): number {
    return Math.floor(Date.now() / 1000);
  },

  /**
   * 获取当前毫秒时间戳
   * 
   * @returns 毫秒时间戳
   */
  timestamp(): number {
    return Date.now();
  },

  /**
   * 拼接 URL 路径
   * 
   * @param values - URL 路径片段
   * @returns 拼接后的 URL
   */
  urlJoin(...values: string[]): string {
    let url = "";
    for (let i = 0; i < values.length; i++)
      url += `${i > 0 ? "/" : ""}${values[i]
        .replace(/^\/*/, "")
        .replace(/\/*$/, "")}`;
    return url;
  },

  /**
   * 毫秒转换为 HH:MM:SS.ms 格式
   * 
   * @param milliseconds - 毫秒数
   * @returns 格式化的时间字符串
   */
  millisecondsToHmss(milliseconds: number | string): string {
    if (_.isString(milliseconds)) return milliseconds;
    const ms = parseInt(`${milliseconds}`, 10);
    const sec = Math.floor(ms / 1000);
    const hours = Math.floor(sec / 3600);
    const minutes = Math.floor((sec - hours * 3600) / 60);
    const seconds = sec - hours * 3600 - minutes * 60;
    const remainingMs = (ms % 60000) - seconds * 1000;
    return `${hours > 9 ? hours : "0" + hours}:${
      minutes > 9 ? minutes : "0" + minutes
    }:${seconds > 9 ? seconds : "0" + seconds}.${remainingMs}`;
  },

  /**
   * 毫秒转换为可读时间字符串
   * 
   * @param milliseconds - 毫秒数
   * @returns 可读时间字符串
   */
  millisecondsToTimeString(milliseconds: number): string {
    if (milliseconds < 1000) return `${milliseconds}ms`;
    if (milliseconds < 60000)
      return `${parseFloat((milliseconds / 1000).toFixed(2))}s`;
    return `${Math.floor(milliseconds / 1000 / 60)}m${Math.floor(
      (milliseconds / 1000) % 60
    )}s`;
  },

  /**
   * RGB 转换为十六进制
   * 
   * @param r - 红色值
   * @param g - 绿色值
   * @param b - 蓝色值
   * @returns 十六进制颜色字符串
   */
  rgbToHex(r: number, g: number, b: number): string {
    return ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  },

  /**
   * 十六进制转换为 RGB
   * 
   * @param hex - 十六进制颜色字符串
   * @returns RGB 数组
   */
  hexToRgb(hex: string): number[] {
    const value = parseInt(hex.replace(/^#/, ""), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  },

  /**
   * 计算 MD5 哈希
   * 
   * @param value - 输入字符串
   * @returns MD5 哈希值
   */
  md5(value: string): string {
    return crypto.createHash("md5").update(value).digest("hex");
  },

  /**
   * 中文字符转换为 Unicode
   * 
   * @param value - 中文字符串
   * @returns Unicode 字符串
   */
  chineseToUnicode(value: string): string {
    let unicodeString = "";
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i).toString(16).toUpperCase();
      unicodeString += "\\u" + ("0000" + code).slice(-4);
    }
    return unicodeString;
  },

  /**
   * 计算 CRC32 校验值
   * 
   * @param value - 输入数据
   * @returns CRC32 校验值
   */
  crc32(value: string | Buffer): number {
    return _.isBuffer(value) ? CRC32.buf(value) : CRC32.str(value);
  },

  /**
   * 数组解析（确保返回数组）
   * 
   * @param value - 输入值
   * @returns 数组
   */
  arrayParse<T>(value: T | T[]): T[] {
    return _.isArray(value) ? value : [value];
  },

  /**
   * 布尔值解析
   * 
   * @param value - 输入值
   * @returns 布尔值
   */
  booleanParse(value: unknown): boolean {
    return value === "true" || value === true;
  },

  /**
   * Base64 编码
   * 
   * @param value - 输入字符串
   * @returns Base64 编码字符串
   */
  encodeBASE64(value: string): string {
    return Buffer.from(value).toString("base64");
  },

  /**
   * Base64 解码
   * 
   * @param value - Base64 字符串
   * @returns 解码后的字符串
   */
  decodeBASE64(value: string): string {
    return Buffer.from(value, "base64").toString();
  },

  /**
   * 获取远程文件的 Base64 编码
   * 
   * @param url - 文件 URL
   * @returns Base64 编码字符串
   */
  async fetchFileBASE64(url: string): Promise<string> {
    const result = await axios.get(url, {
      responseType: "arraybuffer",
    });
    return Buffer.from(result.data as ArrayBuffer).toString("base64");
  },

  /**
   * 音频转码
   * 
   * @param srcPath - 源文件路径
   * @param destPath - 目标文件路径
   * @returns Promise
   */
  async transAudioCode(srcPath: string, destPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const job = sox.transcode(srcPath, destPath, {
        sampleRate: 44100,
        format: "mp3",
        channelCount: 2,
        bitRate: 192 * 1024,
        compressionQuality: 5,
      });
      job.on("error", reject);
      job.on("end", resolve);
      job.start();
    });
  },
};

export default util;

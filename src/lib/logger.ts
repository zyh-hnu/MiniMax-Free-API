import path from 'path';
import _util from 'util';

import 'colors';
import _ from 'lodash';
import fs from 'fs-extra';
import { format as dateFormat } from 'date-fns';

import config from './config.ts';
import util from './util.ts';
import type { LogLevel, ILogSource } from './interfaces/index.ts';

/** 是否为 Vercel 环境 */
const isVercelEnv = process.env.VERCEL;

/** 日志级别颜色映射 */
const LEVEL_COLORS: Record<LogLevel, string> = {
  success: 'green',
  info: 'brightCyan',
  log: 'white',
  debug: 'white',
  warning: 'brightYellow',
  error: 'brightRed',
  fatal: 'red'
};

/**
 * 日志写入器类
 * 负责日志的异步写入和文件管理
 */
class LogWriter {

  /** 日志缓冲区 */
  #buffers: Buffer[] = [];

  constructor() {
    if (!isVercelEnv) {
      fs.ensureDirSync(config.system.logDirPath);
      this.work();
    }
  }

  /**
   * 添加日志到缓冲区
   * 
   * @param content - 日志内容
   */
  push(content: string): void {
    const buffer = Buffer.from(content);
    this.#buffers.push(buffer);
  }

  /**
   * 同步写入日志
   * 
   * @param buffer - 日志缓冲区
   */
  writeSync(buffer: Buffer): void {
    if (isVercelEnv) return;
    const logPath = path.join(config.system.logDirPath, `/${util.getDateString()}.log`);
    fs.appendFileSync(logPath, buffer);
  }

  /**
   * 异步写入日志
   * 
   * @param buffer - 日志缓冲区
   */
  async write(buffer: Buffer): Promise<void> {
    if (isVercelEnv) return;
    const logPath = path.join(config.system.logDirPath, `/${util.getDateString()}.log`);
    await fs.appendFile(logPath, buffer);
  }

  /**
   * 刷新缓冲区到文件
   */
  flush(): void {
    if (this.#buffers.length === 0) return;
    if (isVercelEnv) {
      this.#buffers = [];
      return;
    }
    const buffer = Buffer.concat(this.#buffers);
    this.#buffers = [];
    const logPath = path.join(config.system.logDirPath, `/${util.getDateString()}.log`);
    fs.appendFileSync(logPath, buffer);
  }

  /**
   * 工作循环
   * 定时将缓冲区内容写入文件
   */
  work(): void {
    if (this.#buffers.length === 0) {
      setTimeout(() => this.work(), config.system.logWriteInterval);
      return;
    }
    const buffer = Buffer.concat(this.#buffers);
    this.#buffers = [];
    this.write(buffer)
      .then(() => setTimeout(() => this.work(), config.system.logWriteInterval))
      .catch(err => console.error("Log write error:", err));
  }

}

/**
 * 日志文本类
 * 封装单条日志的所有信息
 */
class LogText {

  /** 日志级别 */
  level: LogLevel;
  /** 日志文本 */
  text: string;
  /** 日志来源 */
  source: ILogSource;
  /** 日志发生时间 */
  time: Date;

  /**
   * 构造日志文本
   * 
   * @param level - 日志级别
   * @param params - 日志参数
   */
  constructor(level: LogLevel, ...params: unknown[]) {
    this.level = level;
    this.text = _util.format.apply(null, params);
    this.source = this.#getStackTopCodeInfo();
    this.time = new Date();
  }

  /**
   * 获取堆栈顶部代码信息
   * 
   * @returns 代码位置信息
   */
  #getStackTopCodeInfo(): ILogSource {
    const unknownInfo: ILogSource = { name: "unknown", codeLine: 0, codeColumn: 0 };
    const stackArray = new Error().stack?.split("\n") || [];
    const text = stackArray[4];
    if (!text) return unknownInfo;
    
    const match = text.match(/at (.+) \((.+)\)/) || text.match(/at (.+)/);
    if (!match || !_.isString(match[2] || match[1])) return unknownInfo;
    
    const temp = match[2] || match[1];
    const _match = temp.match(/([a-zA-Z0-9_\-\.]+)\:(\d+)\:(\d+)$/);
    if (!_match) return unknownInfo;
    
    const [, scriptPath, codeLine, codeColumn] = _match;
    return {
      name: scriptPath ? scriptPath.replace(/.js$/, "") : "unknown",
      path: scriptPath || null,
      codeLine: parseInt(codeLine || "0", 10),
      codeColumn: parseInt(codeColumn || "0", 10)
    };
  }

  /**
   * 转换为字符串
   * 
   * @returns 格式化的日志字符串（简洁格式，类似 Uvicorn）
   */
  toString(): string {
    const levelUpper = this.level.toUpperCase().padEnd(8);
    return `${levelUpper} ${this.text}`;
  }

}

/**
 * 日志记录器类
 * 提供统一的日志记录接口
 */
class Logger {

  /** 日志写入器 */
  #writer: LogWriter;

  constructor() {
    this.#writer = new LogWriter();
  }

  /**
   * 记录日志头
   */
  header(): void {
    const headerText = `\n\n===================== LOG START ${dateFormat(new Date(), "yyyy-MM-dd HH:mm:ss.SSS")} =====================\n\n`;
    this.#writer.writeSync(Buffer.from(headerText));
  }

  /**
   * 记录日志尾
   */
  footer(): void {
    this.#writer.flush();
    const footerText = `\n\n===================== LOG END ${dateFormat(new Date(), "yyyy-MM-dd HH:mm:ss.SSS")} =====================\n\n`;
    this.#writer.writeSync(Buffer.from(footerText));
  }

  /**
   * 记录成功日志
   * 
   * @param params - 日志内容
   */
  success(...params: unknown[]): void {
    const content = new LogText('success', ...params).toString();
    console.info((content as unknown as Record<string, string>)[LEVEL_COLORS.success]);
    this.#writer.push(content + "\n");
  }

  /**
   * 记录信息日志
   * 
   * @param params - 日志内容
   */
  info(...params: unknown[]): void {
    const content = new LogText('info', ...params).toString();
    console.info((content as unknown as Record<string, string>)[LEVEL_COLORS.info]);
    this.#writer.push(content + "\n");
  }

  /**
   * 记录普通日志
   * 
   * @param params - 日志内容
   */
  log(...params: unknown[]): void {
    const content = new LogText('log', ...params).toString();
    console.log((content as unknown as Record<string, string>)[LEVEL_COLORS.log]);
    this.#writer.push(content + "\n");
  }

  /**
   * 记录调试日志
   * 
   * @param params - 日志内容
   */
  debug(...params: unknown[]): void {
    if (!config.system.debug) return;
    const content = new LogText('debug', ...params).toString();
    console.debug((content as unknown as Record<string, string>)[LEVEL_COLORS.debug]);
    this.#writer.push(content + "\n");
  }

  /**
   * 记录警告日志
   * 
   * @param params - 日志内容
   */
  warn(...params: unknown[]): void {
    const content = new LogText('warning', ...params).toString();
    console.warn((content as unknown as Record<string, string>)[LEVEL_COLORS.warning]);
    this.#writer.push(content + "\n");
  }

  /**
   * 记录错误日志
   * 
   * @param params - 日志内容
   */
  error(...params: unknown[]): void {
    const content = new LogText('error', ...params).toString();
    console.error((content as unknown as Record<string, string>)[LEVEL_COLORS.error]);
    this.#writer.push(content);
  }

  /**
   * 记录致命错误日志
   * 
   * @param params - 日志内容
   */
  fatal(...params: unknown[]): void {
    const content = new LogText('fatal', ...params).toString();
    console.error((content as unknown as Record<string, string>)[LEVEL_COLORS.fatal]);
    this.#writer.push(content);
  }

  /**
   * 销毁日志记录器
   * 刷新所有缓冲区内容
   */
  destroy(): void {
    this.#writer.flush();
  }

}

export default new Logger();

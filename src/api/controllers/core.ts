import http2, { ClientHttp2Session } from "http2";
import path from "path";
import type { AxiosRequestConfig, AxiosResponse } from "axios";
import axios from "axios";
import FormData from "form-data";
import _ from "lodash";
import mime from "mime";
import OSS from "ali-oss";

import APIException from "@/lib/exceptions/APIException.ts";
import EX from "@/api/consts/exceptions.ts";
import logger from "@/lib/logger.ts";
import util from "@/lib/util.ts";
import type { IDeviceInfo, IFileRef } from "@/lib/interfaces/index.ts";

// ============================================================================
// 常量定义
// ============================================================================

/** 设备信息有效期（3小时） */
const DEVICE_INFO_EXPIRES = 10800;

/** Agent API 基础 URL */
const AGENT_BASE_URL = "https://agent.minimaxi.com";

/** 文件最大大小（100MB） */
const FILE_MAX_SIZE = 100 * 1024 * 1024;

/** 伪装 Headers */
const FAKE_HEADERS: Record<string, string> = {
  Accept: "application/json, text/plain, */*",
  "Accept-Encoding": "gzip, deflate, br, zstd",
  "Accept-Language": "zh-CN,zh;q=0.9",
  "Cache-Control": "no-cache",
  Origin: "https://agent.minimaxi.com",
  Pragma: "no-cache",
  "Sec-Ch-Ua": '"Chromium";v="142", "Google Chrome";v="142", "Not_A Brand";v="99"',
  "Sec-Ch-Ua-Mobile": "?0",
  "Sec-Ch-Ua-Platform": '"macOS"',
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
};

/** 伪装用户数据 */
const FAKE_USER_DATA: Record<string, string | number | null> = {
  device_platform: "web",
  biz_id: "3",
  app_id: "3001",
  version_code: "22201",
  uuid: null,
  device_id: null,
  os_name: "Mac",
  browser_name: "chrome",
  device_memory: 8,
  cpu_core_num: 11,
  browser_language: "zh-CN",
  browser_platform: "MacIntel",
  user_id: null,
  screen_width: 1920,
  screen_height: 1080,
  unix: null,
  lang: "zh",
  token: null,
};

// ============================================================================
// 缓存管理
// ============================================================================

/** 设备信息缓存映射 */
const deviceInfoMap = new Map<string, IDeviceInfo>();

/** 设备信息请求队列映射 */
const deviceInfoRequestQueueMap: Record<string, Array<(result: IDeviceInfo | Error) => void>> = {};

// ============================================================================
// Token 处理
// ============================================================================

/**
 * 解析认证字符串
 * 
 * @param authorization - 认证字符串
 * @returns Token 数组
 */
function tokenSplit(authorization: string): string[] {
  const token = authorization.replace("Bearer ", "");
  
  // 检查是否是 realUserID+JWTtoken 格式（包含+号）
  if (token.includes("+")) {
    return [token];
  }
  
  // 如果不包含+号，直接使用这个JWT token
  return [token];
}

/**
 * 解析 Token 获取 realUserID 和 JWT Token
 * 
 * @param token - 原始 Token
 * @returns 解析结果
 */
function parseTokenParts(token: string): { realUserID: string; jwtToken: string } {
  const plusIndex = token.indexOf("+");
  
  if (plusIndex !== -1) {
    return {
      realUserID: token.substring(0, plusIndex),
      jwtToken: token.substring(plusIndex + 1),
    };
  }
  
  // 尝试从 JWT 中解析
  try {
    const jwtParts = token.split(".");
    if (jwtParts.length === 3) {
      const payload = JSON.parse(Buffer.from(jwtParts[1], "base64").toString());
      const realUserID = payload.user?.id;
      if (realUserID) {
        return { realUserID, jwtToken: token };
      }
    }
  } catch {
    // 解析失败，返回空值
  }
  
  return { realUserID: token, jwtToken: token };
}

// ============================================================================
// 请求构建
// ============================================================================

/**
 * 构建请求查询字符串
 * 
 * @param deviceInfo - 设备信息
 * @param token - JWT Token
 * @returns 查询字符串
 */
function buildQueryString(deviceInfo: IDeviceInfo, token: string): string {
  const unix = `${Date.now()}`;
  const userData = { ...FAKE_USER_DATA };
  
  userData.uuid = deviceInfo.realUserID;
  userData.device_id = deviceInfo.deviceId || null;
  userData.user_id = deviceInfo.realUserID;
  userData.unix = unix;
  userData.token = token;
  
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(userData)) {
    if (value !== null && value !== undefined) {
      params.append(key, String(value));
    }
  }
  
  return params.toString();
}

/**
 * 构建请求签名
 * 
 * @param uri - 请求 URI（带查询参数）
 * @param data - 请求数据
 * @param unix - Unix 时间戳
 * @returns 签名
 */
function buildSignature(uri: string, data: string, unix: string): string {
  const fullUri = `${uri}${uri.includes("?") ? "&" : "?"}${unix}`;
  return util.md5(`${encodeURIComponent(fullUri)}_${data}${util.md5(unix)}ooui`);
}

/**
 * 构建请求 Headers
 * 
 * @param token - JWT Token
 * @param signature - 签名
 * @param additionalHeaders - 额外 Headers
 * @returns Headers 对象
 */
function buildHeaders(
  token: string,
  signature: string,
  additionalHeaders: Record<string, string> = {}
): Record<string, string> {
  const timestamp = Math.floor(Date.now() / 1000);
  
  return {
    Referer: "https://agent.minimaxi.com/",
    token: token,
    ...FAKE_HEADERS,
    "x-timestamp": `${timestamp}`,
    "x-signature": signature,
    ...additionalHeaders,
  };
}

// ============================================================================
// 设备信息管理
// ============================================================================

/**
 * 请求设备信息
 * 
 * @param token - 认证 Token（realUserID+JWT 格式）
 * @returns 设备信息
 */
async function requestDeviceInfo(token: string): Promise<IDeviceInfo> {
  // 检查是否有正在进行的请求
  if (deviceInfoRequestQueueMap[token]) {
    return new Promise((resolve, reject) => {
      deviceInfoRequestQueueMap[token].push((result) => {
        if (result instanceof Error) {
          reject(result);
        } else {
          resolve(result);
        }
      });
    });
  }
  
  deviceInfoRequestQueueMap[token] = [];
  
  try {
    const { realUserID, jwtToken } = parseTokenParts(token);
    
    if (!realUserID || !jwtToken) {
      throw new Error("Token 格式错误：realUserID 和 token 都不能为空");
    }
    
    logger.info(`Requesting device info for user: ${realUserID}`);
    
    const result = await request(
      "POST",
      "/v1/api/user/device/register",
      { uuid: util.uuid() },
      jwtToken,
      {
        userId: realUserID,
        deviceId: "",
        realUserID: realUserID,
        refreshTime: 0,
      },
      { params: FAKE_USER_DATA }
    );
    
    const { deviceIDStr } = checkResult(result);
    
    const deviceInfo: IDeviceInfo = {
      deviceId: deviceIDStr,
      userId: realUserID,
      realUserID: realUserID,
      refreshTime: util.unixTimestamp() + DEVICE_INFO_EXPIRES,
    };
    
    // 通知等待的队列
    if (deviceInfoRequestQueueMap[token]) {
      deviceInfoRequestQueueMap[token].forEach((resolve) => resolve(deviceInfo));
      delete deviceInfoRequestQueueMap[token];
    }
    
    logger.success(`Device info refreshed successfully`);
    return deviceInfo;
  } catch (error) {
    // 通知等待的队列
    if (deviceInfoRequestQueueMap[token]) {
      const err = error instanceof Error ? error : new Error(String(error));
      deviceInfoRequestQueueMap[token].forEach((resolve) => resolve(err));
      delete deviceInfoRequestQueueMap[token];
    }
    throw error;
  }
}

/**
 * 获取缓存中的设备信息
 * 
 * @param token - 认证 Token
 * @returns 设备信息
 */
async function acquireDeviceInfo(token: string): Promise<IDeviceInfo> {
  let result = deviceInfoMap.get(token);
  
  if (!result || util.unixTimestamp() > result.refreshTime) {
    result = await requestDeviceInfo(token);
    deviceInfoMap.set(token, result);
  }
  
  return result;
}

// ============================================================================
// 文件处理
// ============================================================================

/**
 * 预检查文件 URL 有效性
 * 
 * @param fileUrl - 文件 URL
 */
async function checkFileUrl(fileUrl: string): Promise<void> {
  if (util.isBASE64Data(fileUrl)) return;
  
  const result = await axios.head(fileUrl, {
    timeout: 15000,
    validateStatus: () => true,
  });
  
  if (result.status >= 400) {
    throw new APIException(
      EX.API_FILE_URL_INVALID,
      `File ${fileUrl} is not valid: [${result.status}] ${result.statusText}`
    );
  }
  
  // 检查文件大小
  const contentLength = result.headers["content-length"];
  if (contentLength) {
    const fileSize = parseInt(contentLength, 10);
    if (fileSize > FILE_MAX_SIZE) {
      throw new APIException(
        EX.API_FILE_EXECEEDS_SIZE,
        `File ${fileUrl} exceeds maximum size of ${FILE_MAX_SIZE / 1024 / 1024}MB`
      );
    }
  }
}

/**
 * 上传文件
 * 
 * @param fileUrl - 文件 URL
 * @param token - 认证 Token
 * @returns 文件引用信息
 */
async function uploadFile(fileUrl: string, token: string): Promise<IFileRef> {
  await checkFileUrl(fileUrl);
  
  let filename: string;
  let fileData: Buffer;
  let mimeType: string | null = null;
  
  // 处理 Base64 数据
  if (util.isBASE64Data(fileUrl)) {
    mimeType = util.extractBASE64DataFormat(fileUrl);
    const ext = mime.getExtension(mimeType || "application/octet-stream");
    filename = `${util.uuid()}.${ext || "bin"}`;
    fileData = Buffer.from(util.removeBASE64DataHeader(fileUrl), "base64");
  } else {
    // 下载文件
    filename = `${util.uuid()}${path.extname(fileUrl)}`;
    const response = await axios.get(fileUrl, {
      responseType: "arraybuffer",
      maxContentLength: FILE_MAX_SIZE,
      timeout: 60000,
    });
    fileData = Buffer.from(response.data);
  }
  
  mimeType = mimeType || mime.getType(filename);
  
  const deviceInfo = await acquireDeviceInfo(token);
  
  // 获取上传策略
  const policyResult = await request(
    "GET",
    "/v1/api/files/request_policy",
    {},
    token,
    deviceInfo
  );
  
  const {
    accessKeyId,
    accessKeySecret,
    bucketName,
    dir,
    endpoint,
    securityToken,
  } = checkResult(policyResult);
  
  // 上传到 OSS
  const client = new OSS({
    accessKeyId,
    accessKeySecret,
    bucket: bucketName,
    endpoint,
    stsToken: securityToken,
  });
  
  await client.put(`${dir}/${filename}`, fileData);
  
  // 上传回调
  const callbackResult = await request(
    "POST",
    "/v1/api/files/policy_callback",
    {
      fileName: filename,
      originFileName: filename,
      dir,
      endpoint,
      bucketName,
      size: `${fileData.byteLength}`,
      mimeType,
    },
    token,
    deviceInfo
  );
  
  const { fileID } = checkResult(callbackResult);
  
  // 判断是否为图片
  const isImage = [
    "image/jpeg",
    "image/jpg",
    "image/tiff",
    "image/png",
    "image/bmp",
    "image/gif",
    "image/svg+xml",
    "image/webp",
    "image/ico",
    "image/heic",
    "image/heif",
    "image/x-icon",
    "image/vnd.microsoft.icon",
    "image/x-png",
  ].includes(mimeType || "");
  
  return {
    fileType: isImage ? 2 : 6,
    filename,
    fileId: fileID,
  };
}

// ============================================================================
// 请求处理
// ============================================================================

/**
 * 检查请求结果
 * 
 * @param result - Axios 响应
 * @returns 响应数据
 */
function checkResult<T = unknown>(result: AxiosResponse): T {
  if (!result.data) return null as T;
  
  const { statusInfo, data, base_resp } = result.data;
  
  // 处理 Agent API 格式
  if (base_resp) {
    if (base_resp.status_code !== 0) {
      throw new APIException(
        EX.API_REQUEST_FAILED,
        `[请求 MiniMax 失败]: ${base_resp.status_msg}`
      );
    }
    return data;
  }
  
  // 处理旧格式
  if (_.isObject(statusInfo)) {
    const { code, message } = statusInfo as { code: number; message: string };
    if (code !== 0) {
      throw new APIException(EX.API_REQUEST_FAILED, `[请求 MiniMax 失败]: ${message}`);
    }
    return data;
  }
  
  return result.data;
}

/**
 * 发起 HTTP 请求
 * 
 * @param method - 请求方法
 * @param uri - 请求 URI
 * @param data - 请求数据
 * @param token - JWT Token
 * @param deviceInfo - 设备信息
 * @param options - 请求选项
 * @returns Axios 响应
 */
async function request(
  method: string,
  uri: string,
  data: unknown,
  token: string,
  deviceInfo: IDeviceInfo,
  options: AxiosRequestConfig = {}
): Promise<AxiosResponse> {
  const queryStr = buildQueryString(deviceInfo, token);
  const dataJson = JSON.stringify(data || {});
  const fullUri = `${uri}${uri.includes("?") ? "&" : "?"}${queryStr}`;
  const unix = `${Date.now()}`;
  const yy = buildSignature(fullUri, dataJson, unix);
  const signature = util.md5(`${Math.floor(Date.now() / 1000)}${token}${dataJson}`);
  
  // API 请求日志已简化，如需调试请设置 DEBUG=true
  
  return axios.request({
    method,
    url: `${AGENT_BASE_URL}${fullUri}`,
    data,
    timeout: 15000,
    validateStatus: () => true,
    ...options,
    headers: {
      ...buildHeaders(token, signature, options.headers as Record<string, string>),
      yy,
    },
  });
}

/**
 * 发起流式 HTTP/2 请求
 * 
 * @param method - 请求方法
 * @param uri - 请求 URI
 * @param data - 请求数据
 * @param token - JWT Token
 * @param deviceInfo - 设备信息
 * @param options - 请求选项
 * @returns 会话和流对象
 */
async function requestStream(
  method: string,
  uri: string,
  data: Record<string, unknown>,
  token: string,
  deviceInfo: IDeviceInfo,
  options: AxiosRequestConfig = {}
): Promise<{ session: ClientHttp2Session; stream: http2.ClientHttp2Stream }> {
  const queryStr = buildQueryString(deviceInfo, token);
  const unix = `${Date.now()}`;
  
  // 判断是否需要使用 FormData
  let requestData: Buffer | FormData;
  let contentType = "application/json";
  let dataJson: string;
  
  if (data.voiceBytes && Buffer.isBuffer(data.voiceBytes)) {
    // 音频数据使用 FormData
    const formData = new FormData();
    for (const [key, value] of Object.entries(data)) {
      if (!value) continue;
      if (Buffer.isBuffer(value)) {
        formData.append(key, value, {
          filename: "audio.mp3",
          contentType: "audio/mp3",
        });
      } else {
        formData.append(key, String(value));
      }
    }
    requestData = formData;
    dataJson = `${util.md5(String(data.characterID))}${util.md5(String(data.chatID))}${util.md5(
      (data.voiceBytes as Buffer).subarray(0, 1024)
    )}`;
  } else {
    // 普通 JSON 数据
    dataJson = JSON.stringify(data || {});
    requestData = Buffer.from(dataJson, "utf8");
  }
  
  const fullUri = `${uri}?${queryStr}`;
  const yy = util.md5(`${encodeURIComponent(fullUri)}_${dataJson}${util.md5(unix)}ooui`);
  const signature = util.md5(`${Math.floor(Date.now() / 1000)}${token}${dataJson}`);
  
  // 建立 HTTP/2 连接
  const session = await new Promise<ClientHttp2Session>((resolve, reject) => {
    const sess = http2.connect(AGENT_BASE_URL);
    sess.on("connect", () => resolve(sess));
    sess.on("error", reject);
  });
  
  const headers: Record<string, string> = {
    ":method": method,
    ":path": fullUri,
    ":scheme": "https",
    "content-type": contentType,
    Referer: "https://agent.minimaxi.com/",
    token: token,
    ...FAKE_HEADERS,
    "x-timestamp": `${Math.floor(Date.now() / 1000)}`,
    "x-signature": signature,
    ...(options.headers as Record<string, string> || {}),
    yy,
  };
  
  // 添加 FormData headers
  if (requestData instanceof FormData) {
    Object.assign(headers, requestData.getHeaders());
  }
  
  const stream = session.request(headers);
  stream.setTimeout(120000);
  stream.setEncoding("utf8");
  
  // 发送数据
  if (requestData instanceof FormData) {
    stream.end(requestData.getBuffer());
  } else {
    stream.end(requestData);
  }
  
  return { session, stream };
}

// ============================================================================
// Token 状态检查
// ============================================================================

/**
 * 获取 Token 存活状态
 * 
 * @param token - 认证 Token
 * @returns 是否有效
 */
async function getTokenLiveStatus(token: string): Promise<boolean> {
  try {
    const deviceInfo = await acquireDeviceInfo(token);
    const result = await request(
      "GET",
      "/v1/api/user/info",
      {},
      token,
      deviceInfo
    );
    const { userInfo } = checkResult(result);
    return _.isObject(userInfo);
  } catch {
    deviceInfoMap.delete(token);
    return false;
  }
}

// ============================================================================
// 导出
// ============================================================================

export default {
  acquireDeviceInfo,
  request,
  requestStream,
  checkResult,
  checkFileUrl,
  uploadFile,
  tokenSplit,
  getTokenLiveStatus,
  parseTokenParts,
};

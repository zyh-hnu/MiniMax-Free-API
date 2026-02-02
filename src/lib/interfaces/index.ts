/**
 * 核心接口定义
 * 统一项目中使用的类型定义
 */

// ============================================================================
// 基础类型
// ============================================================================

/** 日志级别 */
export type LogLevel = 'success' | 'info' | 'log' | 'debug' | 'warning' | 'error' | 'fatal';

/** HTTP 方法 */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD' | 'OPTIONS';

/** 消息角色 */
export type MessageRole = 'system' | 'user' | 'assistant';

/** 消息内容类型 */
export type ContentType = 'text' | 'image_url' | 'file';

// ============================================================================
// 配置相关接口
// ============================================================================

/** 服务配置接口 */
export interface IServiceConfig {
  name: string;
  host: string;
  port: number;
  urlPrefix: string;
  bindAddress?: string;
}

/** 系统配置接口 */
export interface ISystemConfig {
  requestLog: boolean;
  tmpDir: string;
  logDir: string;
  logWriteInterval: number;
  logFileExpires: number;
  publicDir: string;
  tmpFileExpires: number;
  requestBody: IRequestBodyConfig;
  debug: boolean;
}

/** 请求体配置接口 */
export interface IRequestBodyConfig {
  enableTypes: string[];
  encoding: string;
  formLimit: string;
  jsonLimit: string;
  textLimit: string;
  xmlLimit: string;
  formidable: {
    maxFileSize: string;
  };
  multipart: boolean;
  parsedMethods: string[];
}

/** 环境配置接口 */
export interface IEnvironment {
  cmdArgs: Record<string, unknown>;
  envVars: Record<string, string | undefined>;
  env: string;
  name?: string;
  host?: string;
  port?: number;
  package: IPackageInfo;
}

/** 包信息接口 */
export interface IPackageInfo {
  name: string;
  version: string;
  description?: string;
  [key: string]: unknown;
}

// ============================================================================
// 请求/响应接口
// ============================================================================

/** 请求对象接口 */
export interface IRequest {
  method: HttpMethod;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  query: Record<string, string>;
  params: Record<string, string>;
  remoteIP?: string;
  time: number;
}

/** 响应对象接口 */
export interface IResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  time: number;
}

/** 响应体接口 */
export interface IResponseBody {
  errcode: number;
  errmsg: string;
  data?: unknown;
  [key: string]: unknown;
}

// ============================================================================
// 消息相关接口
// ============================================================================

/** 消息内容项接口 */
export interface IMessageContentItem {
  type: ContentType;
  text?: string;
  image_url?: { url: string };
  file_url?: { url: string };
}

/** 消息接口 */
export interface IMessage {
  role: MessageRole;
  content: string | IMessageContentItem[];
}

/** OpenAI 兼容的聊天完成请求 */
export interface IChatCompletionRequest {
  model: string;
  messages: IMessage[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  conversation_id?: string;
}

/** OpenAI 兼容的聊天完成响应 */
export interface IChatCompletionResponse {
  id: string;
  model: string;
  object: string;
  choices: IChatChoice[];
  usage: ITokenUsage;
  created: number;
}

/** 聊天选择项接口 */
export interface IChatChoice {
  index: number;
  message?: IChatMessage;
  delta?: IChatDelta;
  finish_reason: string | null;
}

/** 聊天消息接口 */
export interface IChatMessage {
  role: MessageRole;
  content: string;
}

/** 聊天增量接口（流式响应） */
export interface IChatDelta {
  role?: MessageRole;
  content?: string;
}

/** Token 使用统计 */
export interface ITokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

// ============================================================================
// MiniMax API 相关接口
// ============================================================================

/** 设备信息接口 */
export interface IDeviceInfo {
  deviceId: string;
  userId: string;
  realUserID: string;
  refreshTime: number;
}

/** 文件引用接口 */
export interface IFileRef {
  fileType: number;
  fileId: string;
  filename: string;
}

/** MiniMax 发送消息请求 */
export interface IMiniMaxSendMessageRequest {
  msg_type: number;
  text: string;
  chat_type: number;
  attachments: IMiniMaxAttachment[];
  selected_mcp_tools: unknown[];
  backend_config: Record<string, unknown>;
  sub_agent_ids: unknown[];
}

/** MiniMax 附件接口 */
export interface IMiniMaxAttachment {
  file_type: number;
  file_id: string;
  file_name: string;
}

/** MiniMax 响应基础接口 */
export interface IMiniMaxBaseResponse {
  status_code: number;
  status_msg: string;
}

/** MiniMax 发送消息响应 */
export interface IMiniMaxSendMessageResponse {
  chat_id: string | number;
  msg_id: string | number;
  base_resp: IMiniMaxBaseResponse;
}

/** MiniMax 聊天详情响应 */
export interface IMiniMaxChatDetailResponse {
  messages: IMiniMaxChatMessage[];
  base_resp: IMiniMaxBaseResponse;
}

/** MiniMax 聊天消息 */
export interface IMiniMaxChatMessage {
  msg_id: string | number;
  msg_type: number;
  msg_content: string;
  sender_id?: string;
  create_time?: number;
}

/** MiniMax 消息结果 */
export interface IMiniMaxMessageResult {
  chatID?: string | number;
  chat_id?: string | number;
  msgID?: string | number;
  msg_id?: string | number;
  isEnd?: number;
  content: string;
  extra?: Record<string, unknown>;
}

// ============================================================================
// 异常相关接口
// ============================================================================

/** 异常接口 */
export interface IException {
  errcode: number;
  errmsg: string;
  data?: unknown;
  httpStatusCode?: number;
}

/** 异常定义元组 */
export type ExceptionTuple = [number, string];

// ============================================================================
// 路由相关接口
// ============================================================================

/** 路由定义接口 */
export interface IRoute {
  prefix?: string;
  get?: Record<string, RouteHandler>;
  post?: Record<string, RouteHandler>;
  put?: Record<string, RouteHandler>;
  delete?: Record<string, RouteHandler>;
  patch?: Record<string, RouteHandler>;
}

/** 路由处理函数 */
export type RouteHandler = (request: IRequest) => Promise<unknown> | unknown;

// ============================================================================
// 日志相关接口
// ============================================================================

/** 日志文本接口 */
export interface ILogText {
  level: LogLevel;
  text: string;
  source: ILogSource;
  time: Date;
}

/** 日志来源接口 */
export interface ILogSource {
  name: string;
  path?: string | null;
  codeLine: number;
  codeColumn: number;
}

// ============================================================================
// 工具函数相关接口
// ============================================================================

/** 网络接口信息 */
export interface INetworkInterface {
  address: string;
  netmask: string;
  family: string;
  mac: string;
  internal: boolean;
  cidr: string | null;
}

/** Cron 任务配置 */
export interface ICronConfig {
  pattern: string;
  callback: () => void | Promise<void>;
}

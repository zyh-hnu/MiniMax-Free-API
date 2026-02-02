import { PassThrough } from "stream";
import _ from "lodash";

import core from "./core.ts";
import chatManager from "./chat-manager.ts";
import logger from "@/lib/logger.ts";
import util from "@/lib/util.ts";
import type { 
  IMessage, 
  IFileRef, 
  IChatCompletionResponse, 
  IChatChoice,
  ITokenUsage,
  IMiniMaxChatMessage 
} from "@/lib/interfaces/index.ts";

// ============================================================================
// 自动删除配置
// ============================================================================

/** 是否自动删除对话（默认 true，保护隐私） */
const AUTO_DELETE_CHAT = process.env.AUTO_DELETE_CHAT !== "false";

// ============================================================================
// 常量定义
// ============================================================================

/** 模型名称 */
const MODEL_NAME = "hailuo";

/** 最大轮询次数 */
const MAX_POLL_COUNT = 60;

/** 基础轮询间隔（毫秒） */
const BASE_POLL_INTERVAL = 1000;

/** 最大轮询间隔（毫秒） */
const MAX_POLL_INTERVAL = 5000;

/** 内容稳定检查次数 */
const CONTENT_STABLE_THRESHOLD = 2;

// ============================================================================
// 类型定义
// ============================================================================

/** 解析后的 Token 信息 */
interface IParsedToken {
  realUserID: string;
  jwtToken: string;
  deviceInfo: {
    userId: string;
    realUserID: string;
    deviceId: string | number;
    refreshTime: number;
  };
}

/** 轮询配置 */
interface IPollConfig {
  maxPolls: number;
  baseInterval: number;
  maxInterval: number;
  stableThreshold: number;
}

// ============================================================================
// Token 解析
// ============================================================================

/**
 * 解析 Token
 * 
 * @param token - 原始 Token（支持 realUserID+JWTtoken 或直接 JWT 格式）
 * @returns 解析后的 Token 信息
 */
function parseToken(token: string): IParsedToken {
  let realUserID: string;
  let jwtToken: string;

  // 检查是否是 realUserID+JWTtoken 格式
  const plusIndex = token.indexOf("+");
  if (plusIndex !== -1) {
    realUserID = token.substring(0, plusIndex);
    jwtToken = token.substring(plusIndex + 1);

    if (!realUserID || !jwtToken) {
      throw new Error("Token 格式错误：realUserID 和 token 都不能为空");
    }
  } else {
    // 直接的 JWT token 格式
    jwtToken = token;

    // 从 JWT 中提取 realUserID
    const jwtParts = jwtToken.split(".");
    if (jwtParts.length !== 3) {
      throw new Error("Token 格式错误：JWT token 格式不正确");
    }

    try {
      const payload = JSON.parse(Buffer.from(jwtParts[1], "base64").toString());
      realUserID = payload.user?.id;

      if (!realUserID) {
        throw new Error("Token 中缺少用户 ID");
      }
    } catch (e) {
      throw new Error(`Token 解析失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 从 JWT 中提取 deviceID
  let deviceId: string | number = "";
  try {
    const jwtParts = jwtToken.split(".");
    const payload = JSON.parse(Buffer.from(jwtParts[1], "base64").toString());
    deviceId = payload.user?.deviceID || Math.floor(Math.random() * 100000000);
  } catch {
    deviceId = Math.floor(Math.random() * 100000000);
  }

  return {
    realUserID,
    jwtToken,
    deviceInfo: {
      userId: realUserID,
      realUserID,
      deviceId,
      refreshTime: util.unixTimestamp() + 10800,
    },
  };
}

// ============================================================================
// 消息处理
// ============================================================================

/**
 * 提取消息中引用的文件 URL
 * 
 * @param messages - 消息列表
 * @returns URL 列表
 */
function extractRefFileUrls(messages: IMessage[]): string[] {
  const urls: string[] = [];
  if (!messages.length) return urls;

  const lastMessage = messages[messages.length - 1];
  if (_.isArray(lastMessage.content)) {
    for (const item of lastMessage.content) {
      if (!_.isObject(item) || !["file", "image_url"].includes(item.type)) continue;

      if (
        item.type === "file" &&
        _.isObject(item.file_url) &&
        _.isString(item.file_url.url)
      ) {
        urls.push(item.file_url.url);
      } else if (
        item.type === "image_url" &&
        _.isObject(item.image_url) &&
        _.isString(item.image_url.url)
      ) {
        urls.push(item.image_url.url);
      }
    }
  }

  return urls;
}

/**
 * 消息预处理
 * 
 * @param messages - 原始消息列表
 * @param refs - 文件引用列表
 * @returns 处理后的消息格式
 */
function messagesPrepare(
  messages: IMessage[],
  refs: IFileRef[] = []
): Record<string, unknown> {
  let content: string;

  if (messages.length < 2) {
    // 单条消息直接透传
    content = messages.reduce((acc: string, message) => {
      if (_.isArray(message.content)) {
        return message.content.reduce((innerAcc: string, item) => {
          if (!_.isObject(item) || item.type !== "text") return innerAcc;
          return innerAcc + (item.text || "") + "\n";
        }, acc);
      }
      return acc + `${message.content}\n`;
    }, "");
  } else {
    // 多条消息合并为对话格式
    content = messages
      .reduce((acc: string, message) => {
        if (_.isArray(message.content)) {
          return message.content.reduce((innerAcc: string, item) => {
            if (!_.isObject(item) || item.type !== "text") return innerAcc;
            return innerAcc + `${message.role}:${item.text || ""}\n`;
          }, acc);
        }
        return acc + `${message.role}:${message.content}\n`;
      }, "")
      .trim()
      .replace(/\!\[.+\]\(.+\)/g, "");
    content += "\nassistant:\n";
  }

  return {
    msg_type: 1,
    text: content,
    chat_type: 1,
    attachments: refs.length > 0
      ? refs.map((item) => ({
          file_type: item.fileType,
          file_id: item.fileId,
          file_name: item.filename,
        }))
      : [],
    selected_mcp_tools: [],
    backend_config: {},
    sub_agent_ids: [],
  };
}

// ============================================================================
// 轮询机制（带指数退避）
// ============================================================================

/**
 * 计算退避延迟
 * 
 * @param attempt - 当前尝试次数
 * @param baseInterval - 基础间隔
 * @param maxInterval - 最大间隔
 * @returns 延迟时间（毫秒）
 */
function calculateBackoffDelay(
  attempt: number,
  baseInterval: number,
  maxInterval: number
): number {
  // 指数退避：base * 2^attempt，但不超过最大值
  const delay = baseInterval * Math.pow(1.5, attempt);
  return Math.min(delay, maxInterval);
}

/**
 * 等待指定时间
 * 
 * @param ms - 毫秒数
 * @returns Promise
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 轮询获取 AI 回复
 * 
 * @param chatId - 聊天 ID
 * @param token - JWT Token
 * @param deviceInfo - 设备信息
 * @param config - 轮询配置
 * @returns AI 消息
 */
async function pollForAIResponse(
  chatId: string | number,
  token: string,
  deviceInfo: IParsedToken["deviceInfo"],
  config: IPollConfig = {
    maxPolls: MAX_POLL_COUNT,
    baseInterval: BASE_POLL_INTERVAL,
    maxInterval: MAX_POLL_INTERVAL,
    stableThreshold: CONTENT_STABLE_THRESHOLD,
  }
): Promise<IMiniMaxChatMessage> {
  let lastContent = "";
  let stableCount = 0;
  let lastContentLength = 0;

  for (let pollCount = 0; pollCount < config.maxPolls; pollCount++) {
    // 计算退避延迟
    const delay = calculateBackoffDelay(
      pollCount,
      config.baseInterval,
      config.maxInterval
    );
    await sleep(delay);

    const detailResult = await core.request(
      "POST",
      "/matrix/api/v1/chat/get_chat_detail",
      { chat_id: chatId },
      token,
      deviceInfo
    );

    const { messages: chatMessages, base_resp: detailResp } = detailResult.data;

    if (detailResp?.status_code !== 0) {
      logger.warn(`Get chat detail failed: ${detailResp?.status_msg}`);
      continue;
    }

    // 查找 AI 回复（msg_type === 2）
    const aiMessage = chatMessages?.find(
      (msg: IMiniMaxChatMessage) => msg.msg_type === 2
    );

    if (aiMessage?.msg_content) {
      const currentContent = aiMessage.msg_content;
      const currentLength = currentContent.length;

      // 检查内容是否在增长
      if (currentLength > lastContentLength) {
        stableCount = 0;
        lastContent = currentContent;
        lastContentLength = currentLength;
      } else if (currentLength === lastContentLength && lastContentLength > 0) {
        // 内容长度稳定，增加稳定计数
        stableCount++;

        // 如果内容稳定达到阈值，认为完成
        if (stableCount >= config.stableThreshold) {
          return aiMessage;
        }
      }
    }
  }

  throw new Error(`No AI response after ${config.maxPolls} polls`);
}

// ============================================================================
// 流式轮询
// ============================================================================

/**
 * 创建流式轮询
 * 
 * @param chatId - 聊天 ID
 * @param model - 模型名称
 * @param token - JWT Token
 * @param originalToken - 原始 Token（用于删除对话）
 * @param deviceInfo - 设备信息
 * @param transStream - 传输流
 * @param created - 创建时间戳
 * @param config - 轮询配置
 */
async function createStreamingPoll(
  chatId: string | number,
  model: string,
  token: string,
  originalToken: string,
  deviceInfo: IParsedToken["deviceInfo"],
  transStream: PassThrough,
  created: number,
  config: IPollConfig = {
    maxPolls: MAX_POLL_COUNT,
    baseInterval: BASE_POLL_INTERVAL,
    maxInterval: MAX_POLL_INTERVAL,
    stableThreshold: CONTENT_STABLE_THRESHOLD,
  }
): Promise<void> {
  let lastContent = "";
  let stableCount = 0;
  let lastContentLength = 0;

  try {
    for (let pollCount = 0; pollCount < config.maxPolls; pollCount++) {
      // 计算退避延迟
      const delay = calculateBackoffDelay(
        pollCount,
        config.baseInterval,
        config.maxInterval
      );
      await sleep(delay);

      const detailResult = await core.request(
        "POST",
        "/matrix/api/v1/chat/get_chat_detail",
        { chat_id: chatId },
        token,
        deviceInfo
      );

      const { messages: chatMessages, base_resp: detailResp } = detailResult.data;

      if (detailResp?.status_code !== 0) {
        continue;
      }

      const aiMessage = chatMessages?.find(
        (msg: IMiniMaxChatMessage) => msg.msg_type === 2
      );

      if (aiMessage?.msg_content) {
        const currentContent = aiMessage.msg_content;
        const currentLength = currentContent.length;

        // 发送新增内容
        if (currentLength > lastContentLength) {
          const newChunk = currentContent.substring(lastContentLength);
          const chunkData = JSON.stringify({
            id: chatId.toString(),
            model,
            object: "chat.completion.chunk",
            choices: [
              {
                index: 0,
                delta: { content: newChunk },
                finish_reason: null,
              },
            ],
            created,
          });

          if (!transStream.closed) {
            transStream.write(`data: ${chunkData}\n\n`);
          }

          lastContent = currentContent;
          lastContentLength = currentLength;
          stableCount = 0;
        } else if (currentLength === lastContentLength && lastContentLength > 0) {
          stableCount++;

          // 内容稳定，发送完成标记
          if (stableCount >= config.stableThreshold) {
            const doneData = JSON.stringify({
              id: chatId.toString(),
              model,
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { content: "" },
                  finish_reason: "stop",
                },
              ],
              created,
            });

            if (!transStream.closed) {
              transStream.write(`data: ${doneData}\n\n`);
              transStream.end("data: [DONE]\n\n");
            }

            // 自动删除对话（后台异步执行）
            if (AUTO_DELETE_CHAT) {
              (async () => {
                try {
                  await chatManager.deleteChat(chatId, originalToken);
                } catch (err) {
                  logger.warn(`Auto-delete chat ${chatId} failed: ${err instanceof Error ? err.message : String(err)}`);
                }
              })();
            }

            return;
          }
        }
      }
    }

    // 超时处理
    if (!transStream.closed) {
      transStream.end("data: [DONE]\n\n");
    }

    // 超时时也尝试删除对话
    if (AUTO_DELETE_CHAT) {
      (async () => {
        try {
          await chatManager.deleteChat(chatId, originalToken);
        } catch (err) {
          logger.warn(`Auto-delete chat ${chatId} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      })();
    }
  } catch (err) {
    logger.error("Streaming poll error:", err);

    // 发送错误信息
    const errorData = JSON.stringify({
      id: chatId.toString(),
      model,
      object: "chat.completion.chunk",
      choices: [
        {
          index: 0,
          delta: {
            content: `Error: ${err instanceof Error ? err.message : String(err)}`,
          },
          finish_reason: "stop",
        },
      ],
      created,
    });

    if (!transStream.closed) {
      transStream.write(`data: ${errorData}\n\n`);
      transStream.end("data: [DONE]\n\n");
    }

    // 出错时也尝试删除对话
    if (AUTO_DELETE_CHAT) {
      (async () => {
        try {
          await chatManager.deleteChat(chatId, originalToken);
        } catch (deleteErr) {
          logger.warn(`Auto-delete chat ${chatId} failed: ${deleteErr instanceof Error ? deleteErr.message : String(deleteErr)}`);
        }
      })();
    }
  }
}

// ============================================================================
// 对话补全
// ============================================================================

/**
 * Agent API 同步对话补全
 * 
 * @param model - 模型名称
 * @param messages - 消息列表
 * @param token - 认证 Token
 * @returns 对话完成响应
 */
async function createAgentCompletion(
  model = MODEL_NAME,
  messages: IMessage[],
  token: string
): Promise<IChatCompletionResponse> {
  // 提取并上传引用文件
  const refFileUrls = extractRefFileUrls(messages);
  const refs = refFileUrls.length
    ? await Promise.all(refFileUrls.map((fileUrl) => core.uploadFile(fileUrl, token)))
    : [];

  // 解析 Token
  const { jwtToken, deviceInfo } = parseToken(token);

  // 发送消息
  const sendResult = await core.request(
    "POST",
    "/matrix/api/v1/chat/send_msg",
    messagesPrepare(messages, refs),
    jwtToken,
    deviceInfo
  );

  // 检查响应
  if (sendResult?.status !== 200) {
    throw new Error(`HTTP request failed: ${sendResult?.statusText || sendResult?.status}`);
  }

  const { chat_id, base_resp } = sendResult.data;

  if (base_resp?.status_code !== 0) {
    throw new Error(`Send message failed: ${base_resp?.status_msg}`);
  }

  // 轮询获取 AI 回复
  const aiMessage = await pollForAIResponse(chat_id, jwtToken, deviceInfo);

  // 自动删除对话（后台异步执行，不影响响应）
  if (AUTO_DELETE_CHAT) {
    (async () => {
      try {
        await chatManager.deleteChat(chat_id, token);
      } catch (err) {
        // 删除失败仅记录日志，不影响用户体验
        logger.warn(`Auto-delete chat ${chat_id} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  }

  // 构造 OpenAI 兼容响应
  return {
    id: chat_id.toString(),
    model,
    object: "chat.completion",
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: aiMessage.msg_content || "",
        },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    created: util.unixTimestamp(),
  };
}

/**
 * Agent API 流式对话补全
 * 
 * @param model - 模型名称
 * @param messages - 消息列表
 * @param token - 认证 Token
 * @returns 传输流
 */
async function createAgentCompletionStream(
  model = MODEL_NAME,
  messages: IMessage[],
  token: string
): Promise<PassThrough> {
  logger.info(messages);

  // 提取并上传引用文件
  const refFileUrls = extractRefFileUrls(messages);
  const refs = refFileUrls.length
    ? await Promise.all(refFileUrls.map((fileUrl) => core.uploadFile(fileUrl, token)))
    : [];

  // 解析 Token
  const { jwtToken, deviceInfo } = parseToken(token);

  // 创建传输流
  const transStream = new PassThrough();
  const created = util.unixTimestamp();

  // 发送初始 chunk
  const initialData = JSON.stringify({
    id: "",
    model,
    object: "chat.completion.chunk",
    choices: [
      {
        index: 0,
        delta: { role: "assistant", content: "" },
        finish_reason: null,
      },
    ],
    created,
  });

  if (!transStream.closed) {
    transStream.write(`data: ${initialData}\n\n`);
  }

  // 异步处理对话
  (async () => {
    try {
      // 发送消息
      const sendResult = await core.request(
        "POST",
        "/matrix/api/v1/chat/send_msg",
        messagesPrepare(messages, refs),
        jwtToken,
        deviceInfo
      );

      if (sendResult?.status !== 200) {
        throw new Error(`HTTP request failed: ${sendResult?.statusText || sendResult?.status}`);
      }

      const { chat_id, base_resp } = sendResult.data;

      if (base_resp?.status_code !== 0) {
        throw new Error(`Send message failed: ${base_resp?.status_msg}`);
      }

      logger.info(`Message sent, chat_id: ${chat_id}`);

      // 开始流式轮询（传递原始 token 用于删除对话）
      await createStreamingPoll(chat_id, model, jwtToken, token, deviceInfo, transStream, created);
    } catch (err) {
      logger.error("Stream initialization error:", err);

      const errorData = JSON.stringify({
        id: "",
        model,
        object: "chat.completion.chunk",
        choices: [
          {
            index: 0,
            delta: {
              content: `Error: ${err instanceof Error ? err.message : String(err)}`,
            },
            finish_reason: "stop",
          },
        ],
        created,
      });

      if (!transStream.closed) {
        transStream.write(`data: ${errorData}\n\n`);
        transStream.end("data: [DONE]\n\n");
      }
    }
  })();

  return transStream;
}

// ============================================================================
// 复述对话补全（用于语音合成）
// ============================================================================

/**
 * 同步复述对话补全
 * 
 * @param model - 模型名称
 * @param content - 复述内容
 * @param token - 认证 Token
 * @returns 对话完成响应
 */
async function createRepeatCompletion(
  model = MODEL_NAME,
  content: string,
  token: string
): Promise<IChatCompletionResponse> {
  // 解析 Token
  const { jwtToken, deviceInfo } = parseToken(token);

  // 构建复述消息
  const repeatContent = content.replace(/[()（）【】\[\]{}「」『』〖〗《》<>〈〉#]/g, " ");
  const messages: IMessage[] = [
    {
      role: "user",
      content: `user:完整复述以下内容,不要进行任何修改,也不需要进行任何解释。\n${repeatContent}\nassistant:好的,我将开始完整复述:\n`,
    },
  ];

  // 发送消息
  const sendResult = await core.request(
    "POST",
    "/matrix/api/v1/chat/send_msg",
    messagesPrepare(messages),
    jwtToken,
    deviceInfo
  );

  if (sendResult?.status !== 200) {
    throw new Error(`HTTP request failed: ${sendResult?.statusText || sendResult?.status}`);
  }

  const { chat_id, base_resp } = sendResult.data;

  if (base_resp?.status_code !== 0) {
    throw new Error(`Send message failed: ${base_resp?.status_msg}`);
  }

  // 轮询获取 AI 回复
  const aiMessage = await pollForAIResponse(chat_id, jwtToken, deviceInfo);

  logger.info(`\n复述结果：\n${aiMessage.msg_content}`);

  return {
    id: chat_id.toString(),
    model,
    object: "chat.completion",
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: aiMessage.msg_content || "",
        },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    created: util.unixTimestamp(),
  };
}

/**
 * 移除会话
 * 
 * @param convId - 会话 ID
 * @param token - 认证 Token
 */
async function removeConversation(convId: string, token: string): Promise<void> {
  try {
    const { jwtToken, deviceInfo } = parseToken(token);
    const result = await core.request(
      "DELETE",
      `/v1/api/chat/history/${convId}`,
      {},
      jwtToken,
      deviceInfo
    );
    core.checkResult(result);
  } catch (err) {
    // Agent API 可能不支持删除会话，静默失败
    logger.warn(`Failed to remove conversation: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ============================================================================
// 导出
// ============================================================================

export default {
  createAgentCompletion,
  createAgentCompletionStream,
  createRepeatCompletion,
  removeConversation,
};

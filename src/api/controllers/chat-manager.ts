import core from "./core.ts";
import logger from "@/lib/logger.ts";
import util from "@/lib/util.ts";
import type { IDeviceInfo } from "@/lib/interfaces/index.ts";

// ============================================================================
// 类型定义
// ============================================================================

/** 解析后的 Token 信息 */
interface IParsedToken {
  realUserID: string;
  jwtToken: string;
  deviceInfo: IDeviceInfo;
}

/** 聊天会话信息 */
export interface IChatSession {
  chat_id: string | number;
  title?: string;
  create_time?: number;
  last_msg_time?: number;
}

/** 删除对话响应 */
export interface IDeleteChatResponse {
  base_resp: {
    status_code: number;
    status_msg: string;
  };
}

/** 获取对话列表响应 */
export interface IGetChatListResponse {
  base_resp: {
    status_code: number;
    status_msg: string;
  };
  chat_list?: IChatSession[];
  total?: number;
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
      deviceId: String(deviceId),
      userId: realUserID,
      realUserID: realUserID,
      refreshTime: util.unixTimestamp() + 10800,
    },
  };
}

// ============================================================================
// 对话管理功能
// ============================================================================

/**
 * 删除单个对话
 * 
 * @param chatId - 对话 ID
 * @param token - 认证 Token
 * @returns 删除结果
 */
async function deleteChat(
  chatId: string | number,
  token: string
): Promise<IDeleteChatResponse> {
  const { jwtToken, deviceInfo } = parseToken(token);

  const result = await core.request(
    "POST",
    "/matrix/api/v1/chat/delete_chat",
    { chat_id: chatId },
    jwtToken,
    deviceInfo
  );

  if (result?.status !== 200) {
    throw new Error(`Delete chat failed: ${result?.statusText || result?.status}`);
  }

  const response = result.data as IDeleteChatResponse;

  if (response.base_resp?.status_code !== 0) {
    throw new Error(`Delete chat failed: ${response.base_resp?.status_msg}`);
  }

  return response;
}

/**
 * 批量删除对话
 * 
 * @param chatIds - 对话 ID 列表
 * @param token - 认证 Token
 * @returns 删除结果列表
 */
async function batchDeleteChats(
  chatIds: (string | number)[],
  token: string
): Promise<IDeleteChatResponse[]> {
  logger.info(`Batch deleting ${chatIds.length} chats`);

  const results: IDeleteChatResponse[] = [];
  const errors: Array<{ chatId: string | number; error: Error }> = [];

  // 串行删除，避免触发频率限制
  for (const chatId of chatIds) {
    try {
      const result = await deleteChat(chatId, token);
      results.push(result);
      // 添加短暂延迟，避免请求过快
      await new Promise((resolve) => setTimeout(resolve, 100));
    } catch (error) {
      errors.push({
        chatId,
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  }

  if (errors.length > 0) {
    logger.warn(`Failed to delete ${errors.length} chats`);
    errors.forEach(({ chatId, error }) => {
      logger.warn(`  - Chat ${chatId}: ${error.message}`);
    });
  }

  logger.success(`Successfully deleted ${results.length}/${chatIds.length} chats`);
  return results;
}

/**
 * 获取对话列表
 * 
 * @param token - 认证 Token
 * @param limit - 获取数量限制
 * @param offset - 偏移量
 * @returns 对话列表
 */
async function getChatList(
  token: string,
  limit = 20,
  offset = 0
): Promise<IChatSession[]> {
  const { jwtToken, deviceInfo } = parseToken(token);

  logger.info(`Fetching chat list (limit: ${limit}, offset: ${offset})`);

  // 尝试多个可能的接口路径
  const possibleEndpoints = [
    "/matrix/api/v1/chat/get_chat_list",
    "/v1/api/chat/history/list",
    "/matrix/api/v1/chat/list",
    "/v1/api/chat/list",
  ];

  let lastError: Error | null = null;

  for (const endpoint of possibleEndpoints) {
    try {
      const result = await core.request(
        "POST",
        endpoint,
        {
          limit,
          offset,
          order: "desc",
        },
        jwtToken,
        deviceInfo
      );

      if (result?.status === 200) {
        const response = result.data as IGetChatListResponse;

        if (response.base_resp?.status_code === 0) {
          const chatList = response.chat_list || [];
          logger.success(`Retrieved ${chatList.length} chats via ${endpoint}`);
          return chatList;
        }
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      // 继续尝试下一个端点
      continue;
    }
  }

  throw new Error(`Get chat list failed: ${lastError?.message || "All endpoints failed"}`);
}

/**
 * 清空所有对话
 * 
 * @param token - 认证 Token
 * @param batchSize - 每批删除数量
 * @returns 删除结果
 */
async function clearAllChats(
  token: string,
  batchSize = 20
): Promise<{
  totalDeleted: number;
  totalFailed: number;
  details: Array<{ chatId: string | number; success: boolean; error?: string }>;
}> {
  logger.info("Starting to clear all chats...");

  const allChats: IChatSession[] = [];
  let offset = 0;
  let hasMore = true;

  // 获取所有对话
  while (hasMore) {
    const chats = await getChatList(token, batchSize, offset);
    if (chats.length === 0) {
      hasMore = false;
    } else {
      allChats.push(...chats);
      offset += chats.length;
      // 如果返回数量小于 batchSize，说明没有更多了
      if (chats.length < batchSize) {
        hasMore = false;
      }
    }
  }

  logger.info(`Found ${allChats.length} chats to delete`);

  const details: Array<{ chatId: string | number; success: boolean; error?: string }> = [];
  let totalDeleted = 0;
  let totalFailed = 0;

  // 批量删除
  for (const chat of allChats) {
    try {
      await deleteChat(chat.chat_id, token);
      details.push({ chatId: chat.chat_id, success: true });
      totalDeleted++;
      // 添加短暂延迟
      await new Promise((resolve) => setTimeout(resolve, 100));
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      details.push({ chatId: chat.chat_id, success: false, error: errorMsg });
      totalFailed++;
    }
  }

  logger.success(`Cleared ${totalDeleted} chats, ${totalFailed} failed`);

  return {
    totalDeleted,
    totalFailed,
    details,
  };
}

// ============================================================================
// 导出
// ============================================================================

export default {
  deleteChat,
  batchDeleteChats,
  getChatList,
  clearAllChats,
};

export {
  deleteChat,
  batchDeleteChats,
  getChatList,
  clearAllChats,
};

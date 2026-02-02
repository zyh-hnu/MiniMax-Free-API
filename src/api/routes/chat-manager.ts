import _ from 'lodash';
import Request from '@/lib/request/Request.ts';
import Response from '@/lib/response/Response.ts';
import chatManager from '../controllers/chat-manager.ts';
import logger from "@/lib/logger.ts";

export default {

    prefix: '/chat-manager',

    // ============================================================================
    // 路由：获取对话列表
    // ============================================================================

    /**
     * GET /chat-manager/list
     * 
     * 获取对话列表
     * 
     * Query 参数:
     * - limit: 获取数量限制 (默认 20)
     * - offset: 偏移量 (默认 0)
     */
    get: {
        '/list': async (request: Request) => {
            request.validate('headers.authorization', _.isString);

            const authorization = request.headers.authorization || "";
            const token = authorization.replace("Bearer ", "");

            if (!token) {
                throw new Error("缺少 Authorization Token");
            }

            const limit = parseInt(request.query.limit as string) || 20;
            const offset = parseInt(request.query.offset as string) || 0;

            logger.info(`[Chat Manager] Getting chat list (limit: ${limit}, offset: ${offset})`);

            const chatList = await chatManager.getChatList(token, limit, offset);

            return new Response(
                {
                    list: chatList,
                    total: chatList.length,
                },
                "获取对话列表成功"
            );
        },

        // ============================================================================
        // 路由：获取对话详情
        // ============================================================================

        /**
         * GET /chat-manager/detail/:chat_id
         * 
         * 获取对话详情
         */
        '/detail/:chat_id': async (request: Request) => {
            request.validate('headers.authorization', _.isString);

            const authorization = request.headers.authorization || "";
            const token = authorization.replace("Bearer ", "");

            if (!token) {
                throw new Error("缺少 Authorization Token");
            }

            const chatId = request.params.chat_id;

            if (!chatId) {
                throw new Error("缺少 chat_id 参数");
            }

            logger.info(`[Chat Manager] Getting chat detail: ${chatId}`);

            // 导入 core 模块
            const { default: core } = await import("../controllers/core.ts");
            const { default: util } = await import("@/lib/util.ts");

            // 解析 Token 获取 deviceInfo
            const tokenParts = token.split("+");
            let realUserID: string;
            let jwtToken: string;

            if (tokenParts.length === 2) {
                realUserID = tokenParts[0];
                jwtToken = tokenParts[1];
            } else {
                jwtToken = token;
                const jwtParts = jwtToken.split(".");
                const payload = JSON.parse(Buffer.from(jwtParts[1], "base64").toString());
                realUserID = payload.user?.id;
            }

            const deviceInfo = {
                deviceId: "",
                userId: realUserID,
                realUserID: realUserID,
                refreshTime: util.unixTimestamp() + 10800,
            };

            const result = await core.request(
                "POST",
                "/matrix/api/v1/chat/get_chat_detail",
                { chat_id: chatId },
                jwtToken,
                deviceInfo
            );

            return new Response(result.data, "获取对话详情成功");
        }
    },

    // ============================================================================
    // 路由：删除单个对话
    // ============================================================================

    /**
     * POST /chat-manager/delete
     * 
     * 删除单个对话
     * 
     * Body 参数:
     * - chat_id: 对话 ID (必填)
     */
    post: {
        '/delete': async (request: Request) => {
            request
                .validate('headers.authorization', _.isString)
                .validate('body.chat_id', (v: unknown) => _.isString(v) || _.isNumber(v));

            const authorization = request.headers.authorization || "";
            const token = authorization.replace("Bearer ", "");

            if (!token) {
                throw new Error("缺少 Authorization Token");
            }

            const { chat_id: chatId } = request.body as { chat_id: string | number };

            logger.info(`[Chat Manager] Deleting chat: ${chatId}`);

            const result = await chatManager.deleteChat(chatId, token);

            return new Response(
                {
                    chat_id: chatId,
                    status: result.base_resp,
                },
                "删除对话成功"
            );
        },

        // ============================================================================
        // 路由：批量删除对话
        // ============================================================================

        /**
         * POST /chat-manager/batch-delete
         * 
         * 批量删除对话
         * 
         * Body 参数:
         * - chat_ids: 对话 ID 列表 (必填，数组)
         */
        '/batch-delete': async (request: Request) => {
            request
                .validate('headers.authorization', _.isString)
                .validate('body.chat_ids', _.isArray);

            const authorization = request.headers.authorization || "";
            const token = authorization.replace("Bearer ", "");

            if (!token) {
                throw new Error("缺少 Authorization Token");
            }

            const { chat_ids: chatIds } = request.body as { chat_ids: (string | number)[] };

            if (!chatIds || chatIds.length === 0) {
                throw new Error("chat_ids 不能为空数组");
            }

            logger.info(`[Chat Manager] Batch deleting ${chatIds.length} chats`);

            const results = await chatManager.batchDeleteChats(chatIds, token);

            const successCount = results.filter(
                (r) => r.base_resp.status_code === 0
            ).length;

            return new Response(
                {
                    total: chatIds.length,
                    success: successCount,
                    failed: chatIds.length - successCount,
                    results: results.map((r, i) => ({
                        chat_id: chatIds[i],
                        status: r.base_resp,
                    })),
                },
                `批量删除完成，成功 ${successCount}/${chatIds.length}`
            );
        },

        // ============================================================================
        // 路由：清空所有对话
        // ============================================================================

        /**
         * POST /chat-manager/clear-all
         * 
         * 清空所有对话（危险操作）
         * 
         * Body 参数:
         * - confirm: 确认清空，必须为 true
         * - batch_size: 每批删除数量 (可选，默认 20)
         */
        '/clear-all': async (request: Request) => {
            request.validate('headers.authorization', _.isString);

            const authorization = request.headers.authorization || "";
            const token = authorization.replace("Bearer ", "");

            if (!token) {
                throw new Error("缺少 Authorization Token");
            }

            const { confirm, batch_size: batchSize } = request.body as {
                confirm?: boolean;
                batch_size?: number;
            };

            if (confirm !== true) {
                throw new Error("请设置 confirm: true 确认清空所有对话");
            }

            logger.warn("[Chat Manager] Clearing all chats!");

            const result = await chatManager.clearAllChats(token, batchSize || 20);

            return new Response(
                {
                    total_deleted: result.totalDeleted,
                    total_failed: result.totalFailed,
                    details: result.details,
                },
                `清空完成，成功删除 ${result.totalDeleted} 个对话`
            );
        }
    }

};

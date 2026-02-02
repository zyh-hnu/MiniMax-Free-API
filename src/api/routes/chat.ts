import _ from 'lodash';

import Request from '@/lib/request/Request.ts';
import Response from '@/lib/response/Response.ts';
import core from '../controllers/core.ts';
import chat from "@/api/controllers/chat-agent.ts";
import type { IChatCompletionRequest } from "@/lib/interfaces/index.ts";

export default {

    prefix: '/v1/chat',

    post: {

        '/completions': async (request: Request) => {
            request
                .validate('body.conversation_id', (v: unknown) => _.isUndefined(v) || _.isString(v))
                .validate('body.messages', _.isArray)
                .validate('headers.authorization', _.isString);
            
            // token 切分
            const tokens = core.tokenSplit(request.headers.authorization);
            // 随机挑选一个 token
            const token = _.sample(tokens);
            
            if (!token) {
                throw new Error("No valid token provided");
            }
            
            const { model, conversation_id: convId, messages, stream } = request.body as IChatCompletionRequest;
            
            if (stream) {
                const streamResponse = await chat.createAgentCompletionStream(model, messages, token);
                return new Response(streamResponse, {
                    type: "text/event-stream"
                });
            } else {
                return await chat.createAgentCompletion(model, messages, token);
            }
        }

    }

};

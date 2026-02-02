import Koa from 'koa';
import KoaRouter from 'koa-router';
import koaRange from 'koa-range';
import koaCors from "koa2-cors";
import { koaBody } from 'koa-body';
import _ from 'lodash';
import 'colors';

import Exception from './exceptions/Exception.ts';
import Request from './request/Request.ts';
import Response from './response/Response.ts';
import FailureBody from './response/FailureBody.ts';
import EX from './consts/exceptions.ts';
import logger from './logger.ts';
import config from './config.ts';

class Server {

    app;
    router;
    
    constructor() {
        this.app = new Koa();
        this.app.use(koaCors());
        // 范围请求支持
        this.app.use(koaRange);
        this.router = new KoaRouter({ prefix: config.service.urlPrefix });
        // 前置处理异常拦截
        this.app.use(async (ctx: any, next: Function) => {
            if(ctx.request.type === "application/xml" || ctx.request.type === "application/ssml+xml")
                ctx.req.headers["content-type"] = "text/xml";
            try { await next() }
            catch (err) {
                logger.error(err);
                const failureBody = new FailureBody(err);
                new Response(failureBody).injectTo(ctx);
            }
        });
        // 载荷解析器支持
        this.app.use(koaBody(_.clone(config.system.requestBody)));
        this.app.on("error", (err: any) => {
            // 忽略连接重试、中断、管道、取消错误
            if (["ECONNRESET", "ECONNABORTED", "EPIPE", "ECANCELED"].includes(err.code)) return;
            logger.error(err);
        });
    }

    /**
     * 获取带颜色的状态码
     * 
     * @param status - HTTP 状态码
     * @returns 带颜色的状态码字符串
     */
    #getColoredStatus(status: number): string {
        const statusText = status.toString();
        if (status >= 200 && status < 300) {
            return statusText.green;
        } else if (status >= 400 && status < 500) {
            return statusText.red;
        } else if (status >= 500) {
            return statusText.red;
        } else {
            return statusText.yellow;
        }
    }

    /**
     * 附加路由
     * 
     * @param routes 路由列表
     */
    attachRoutes(routes: any[]) {
        routes.forEach((route: any) => {
            const prefix = route.prefix || "";
            for (let method in route) {
                if(method === "prefix") continue;
                if (!_.isObject(route[method])) {
                    continue;
                }
                for (let uri in route[method]) {
                    this.router[method](`${prefix}${uri}`, async ctx => {
                        const { request, response } = await this.#requestProcessing(ctx, route[method][uri]);
                        if(response != null && config.system.requestLog) {
                            const status = ctx.status || 200;
                            const coloredStatus = this.#getColoredStatus(status);
                            logger.info(`${request.remoteIP || "127.0.0.1"} - "${request.method} ${request.url} HTTP/1.1" ${coloredStatus}`);
                        }
                    });
                }
            }
        });
        this.app.use(this.router.routes());
        this.app.use((ctx: any) => {
            const request = new Request(ctx);
            const message = `[请求有误]: 正确请求为 POST -> /v1/chat/completions，当前请求为 ${ctx.request.method} -> ${ctx.request.url} 请纠正`;
            const failureBody = new FailureBody(new Error(message));
            const response = new Response(failureBody);
            response.injectTo(ctx);
            if(config.system.requestLog) {
                const status = ctx.status || 404;
                const coloredStatus = this.#getColoredStatus(status);
                logger.info(`${request.remoteIP || "127.0.0.1"} - "${request.method} ${request.url} HTTP/1.1" ${coloredStatus}`);
            }
        });
    }

    /**
     * 请求处理
     *
     * @param ctx 上下文
     * @param routeFn 路由方法
     */
    #requestProcessing(ctx: any, routeFn: Function): Promise<any> {
        return new Promise(resolve => {
            const request = new Request(ctx);

            const handleError = (err: any) => {
                logger.error(err);
                const failureBody = new FailureBody(err);
                const response = new Response(failureBody);
                response.injectTo(ctx);
                resolve({ request, response });
            };

            try {
                routeFn(request)
                    .then(response => {
                        try {
                            if(!Response.isInstance(response)) {
                                const _response = new Response(response);
                                _response.injectTo(ctx);
                                return resolve({ request, response: _response });
                            }
                            response.injectTo(ctx);
                            resolve({ request, response });
                        }
                        catch(err) {
                            handleError(err);
                        }
                    })
                    .catch(handleError);
            }
            catch(err) {
                handleError(err);
            }
        });
    }

    /**
     * 监听端口
     */
    async listen() {
        const host = config.service.host;
        const port = config.service.port;
        await Promise.all([
            new Promise((resolve, reject) => {
                if(host === "0.0.0.0" || host === "localhost" || host === "127.0.0.1")
                    return resolve(null);
                this.app.listen(port, "localhost", err => {
                    if(err) return reject(err);
                    resolve(null);
                });
            }),
            new Promise((resolve, reject) => {
                this.app.listen(port, host, err => {
                    if(err) return reject(err);
                    resolve(null);
                });
            })
        ]);
        logger.info(`Server listening on http://${host === "0.0.0.0" ? "0.0.0.0" : host}:${port}`);
    }

}

export default new Server();

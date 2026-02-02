import Exception from './Exception.ts';
import type { ExceptionTuple } from '@/lib/interfaces/index.ts';

/**
 * API 异常类
 * 用于表示 API 请求相关的异常
 */
export default class APIException extends Exception {

    /**
     * 构造 API 异常
     * 
     * @param exception - 异常元组 [错误码, 错误消息]
     * @param errmsg - 可选的覆盖错误消息
     */
    constructor(exception: ExceptionTuple, errmsg?: string) {
        super(exception, errmsg);
        
        // 保持堆栈跟踪
        Error.captureStackTrace(this, this.constructor);
    }

}

import assert from 'assert';
import _ from 'lodash';
import type { ExceptionTuple, IException } from '@/lib/interfaces/index.ts';

/**
 * 基础异常类
 * 所有自定义异常的基类
 */
export default class Exception extends Error implements IException {

    /** 错误码 */
    errcode: number;
    /** 错误消息 */
    errmsg: string;
    /** 附加数据 */
    data: unknown;
    /** HTTP 状态码 */
    httpStatusCode?: number;

    /**
     * 构造异常
     * 
     * @param exception - 异常元组 [错误码, 错误消息]
     * @param _errmsg - 可选的覆盖错误消息
     */
    constructor(exception: ExceptionTuple, _errmsg?: string) {
        assert(_.isArray(exception), 'Exception must be Array');
        const [errcode, errmsg] = exception;
        assert(_.isFinite(errcode), 'Exception errcode invalid');
        assert(_.isString(errmsg), 'Exception errmsg invalid');
        super(_errmsg || errmsg);
        this.errcode = errcode;
        this.errmsg = _errmsg || errmsg;
        this.data = null;
        
        // 保持堆栈跟踪
        Error.captureStackTrace(this, this.constructor);
    }

    /**
     * 比较异常类型
     * 
     * @param exception - 要比较的异常元组
     * @returns 是否是同一类型异常
     */
    compare(exception: ExceptionTuple): boolean {
        const [errcode] = exception;
        return this.errcode === errcode;
    }

    /**
     * 设置 HTTP 状态码
     * 
     * @param value - HTTP 状态码
     * @returns 当前异常实例（链式调用）
     */
    setHTTPStatusCode(value: number): this {
        this.httpStatusCode = value;
        return this;
    }

    /**
     * 设置附加数据
     * 
     * @param value - 附加数据
     * @returns 当前异常实例（链式调用）
     */
    setData(value: unknown): this {
        this.data = _.defaultTo(value, null);
        return this;
    }

    /**
     * 转换为 JSON 对象
     * 
     * @returns 异常对象的纯数据表示
     */
    toJSON(): Record<string, unknown> {
        return {
            errcode: this.errcode,
            errmsg: this.errmsg,
            data: this.data,
            httpStatusCode: this.httpStatusCode,
            stack: this.stack
        };
    }

}

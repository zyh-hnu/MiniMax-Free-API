# MiniMax 对话管理 API 文档

## 概述

本文档描述了 MiniMax Free API 的对话管理功能，包括获取对话列表、删除对话、批量删除对话等操作。

## 接口列表

### 1. 获取对话列表

获取当前用户的所有对话列表。

**请求**

```http
GET /chat-manager/list?limit=20&offset=0
Authorization: Bearer {token}
```

**参数说明**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| limit | number | 否 | 返回数量限制，默认 20 |
| offset | number | 否 | 偏移量，默认 0 |

**响应示例**

```json
{
  "code": 0,
  "message": "获取对话列表成功",
  "data": {
    "list": [
      {
        "chat_id": "362396117922735",
        "title": "对话标题",
        "create_time": 1700000000,
        "last_msg_time": 1700000100
      }
    ],
    "total": 1
  }
}
```

---

### 2. 删除单个对话

删除指定的对话。

**请求**

```http
POST /chat-manager/delete
Authorization: Bearer {token}
Content-Type: application/json

{
  "chat_id": "362396117922735"
}
```

**参数说明**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| chat_id | string/number | 是 | 要删除的对话 ID |

**响应示例**

```json
{
  "code": 0,
  "message": "删除对话成功",
  "data": {
    "chat_id": "362396117922735",
    "status": {
      "status_code": 0,
      "status_msg": "success"
    }
  }
}
```

---

### 3. 批量删除对话

批量删除多个对话。

**请求**

```http
POST /chat-manager/batch-delete
Authorization: Bearer {token}
Content-Type: application/json

{
  "chat_ids": ["362396117922735", "362396117922736"]
}
```

**参数说明**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| chat_ids | array | 是 | 要删除的对话 ID 列表 |

**响应示例**

```json
{
  "code": 0,
  "message": "批量删除完成，成功 2/2",
  "data": {
    "total": 2,
    "success": 2,
    "failed": 0,
    "results": [
      {
        "chat_id": "362396117922735",
        "status": {
          "status_code": 0,
          "status_msg": "success"
        }
      },
      {
        "chat_id": "362396117922736",
        "status": {
          "status_code": 0,
          "status_msg": "success"
        }
      }
    ]
  }
}
```

---

### 4. 清空所有对话

**⚠️ 危险操作**：删除当前用户的所有对话记录。

**请求**

```http
POST /chat-manager/clear-all
Authorization: Bearer {token}
Content-Type: application/json

{
  "confirm": true,
  "batch_size": 20
}
```

**参数说明**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| confirm | boolean | 是 | 必须设置为 `true` 确认操作 |
| batch_size | number | 否 | 每批删除数量，默认 20 |

**响应示例**

```json
{
  "code": 0,
  "message": "清空完成，成功删除 15 个对话",
  "data": {
    "total_deleted": 15,
    "total_failed": 0,
    "details": [
      {
        "chatId": "362396117922735",
        "success": true
      }
    ]
  }
}
```

---

### 5. 获取对话详情

获取指定对话的详细信息。

**请求**

```http
GET /chat-manager/detail/{chat_id}
Authorization: Bearer {token}
```

**参数说明**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| chat_id | string | 是 | 对话 ID（URL 参数） |

**响应示例**

```json
{
  "code": 0,
  "message": "获取对话详情成功",
  "data": {
    "base_resp": {
      "status_code": 0,
      "status_msg": "success"
    },
    "messages": [
      {
        "msg_id": "123456",
        "msg_type": 1,
        "msg_content": "你好",
        "sender_id": "user_id",
        "create_time": 1700000000
      }
    ]
  }
}
```

---

## Token 格式

所有接口都需要在请求头中携带 Authorization Token，支持两种格式：

### 格式 1：realUserID + JWT Token

```
Authorization: Bearer {realUserID}+{JWTToken}
```

示例：
```
Authorization: Bearer 474619682535706633+eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```

### 格式 2：纯 JWT Token

```
Authorization: Bearer {JWTToken}
```

示例：
```
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```

---

## 错误码

| 状态码 | 说明 |
|--------|------|
| 400 | 请求参数错误 |
| 401 | 缺少或无效的 Token |
| 500 | 服务器内部错误 |

**错误响应示例**

```json
{
  "code": 400,
  "message": "缺少 chat_id 参数",
  "data": null
}
```

---

## 使用示例

### cURL 示例

**获取对话列表**

```bash
curl -X GET "http://localhost:3000/chat-manager/list?limit=10" \
  -H "Authorization: Bearer YOUR_TOKEN"
```

**删除单个对话**

```bash
curl -X POST "http://localhost:3000/chat-manager/delete" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"chat_id": "362396117922735"}'
```

**批量删除对话**

```bash
curl -X POST "http://localhost:3000/chat-manager/batch-delete" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"chat_ids": ["362396117922735", "362396117922736"]}'
```

**清空所有对话**

```bash
curl -X POST "http://localhost:3000/chat-manager/clear-all" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"confirm": true}'
```

---

## 注意事项

1. **频率限制**：批量删除操作会自动添加 100ms 的延迟，避免触发 API 频率限制
2. **数据安全**：清空所有对话操作不可逆，请谨慎使用
3. **Token 有效期**：确保使用的 Token 未过期，否则接口会返回 401 错误
4. **对话 ID**：对话 ID 可以是字符串或数字类型

---

## 逆向分析记录

### 删除对话接口

通过浏览器开发者工具抓包获取：

- **URL**: `POST https://agent.minimaxi.com/matrix/api/v1/chat/delete_chat`
- **请求体**: `{"chat_id": 362396117922735}`
- **响应**: `{"base_resp":{"status_code":0,"status_msg":"success"}}`

### 签名算法

请求需要携带以下 Headers：

- `token`: JWT Token
- `x-signature`: MD5 签名
- `x-timestamp`: 时间戳
- `yy`: 额外的 MD5 签名

签名生成逻辑详见 `src/api/controllers/core.ts`

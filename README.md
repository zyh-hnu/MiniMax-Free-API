# MiniMax Free API

<p align="center">
  <a href="https://github.com/zyh-hnu/MiniMax-Free-API/stargazers">
    <img alt="GitHub Stars" src="https://img.shields.io/github/stars/zyh-hnu/MiniMax-Free-API?style=social">
  </a>
  <a href="https://github.com/zyh-hnu/MiniMax-Free-API/issues">
    <img alt="GitHub Issues" src="https://img.shields.io/github/issues/zyh-hnu/MiniMax-Free-API">
  </a>
  <a href="https://github.com/zyh-hnu/MiniMax-Free-API/blob/main/LICENSE">
    <img alt="License" src="https://img.shields.io/github/license/zyh-hnu/MiniMax-Free-API">
  </a>
</p>

<p align="center">
  <span>中文</span> | <a href="README_EN.md">English</a>
</p>

> 🚀 MiniMax AI 免费接口服务，支持 MiniMax-M2、MiniMax-M2-Stable 等模型，提供 OpenAI 兼容的 API 接口。

## ⚠️ 免责声明

**使用风险**：本项目基于逆向工程实现，接口稳定性无法保证。MiniMax 官方可能随时调整接口参数或加强风控策略。

**使用限制**：本项目仅限个人自用学习研究，**严禁对外提供公共服务或商业使用**。对外服务会对官方服务器造成压力，也可能违反相关法律法规。

**责任声明**：使用本项目产生的一切风险由使用者自行承担。建议有长期使用需求的用户前往 [MiniMax 官方平台](https://www.minimaxi.com/platform) 付费使用官方 API。

**资金声明**：本项目为开源研究性质项目，不接受任何形式的资金捐赠或交易。

## ✨ 功能特性

- 🤖 **智能对话** - 支持 MiniMax-M2、MiniMax-M2-Stable 等模型
- 🔄 **流式输出** - 支持 SSE 流式响应，实时返回 AI 回复
- 🗣️ **语音合成** - 支持多种音色，将文本转换为自然语音
- 🎙️ **语音识别** - 支持音频文件转录为文本
- 🖼️ **图像解析** - 支持图片理解和多模态对话
- 🧹 **自动清理** - 对话完成后自动删除会话记录，保护隐私
- 🔑 **多 Token 轮询** - 支持多个账号 Token 自动轮询
- 🎯 **OpenAI 兼容** - 完全兼容 OpenAI API 格式

## 🚀 快速开始

### 获取 Token

1. 访问 [MiniMax Agent](https://agent.minimaxi.com/) 并登录
2. 按 F12 打开浏览器开发者工具
3. 切换到 **Application** 面板 → **Local Storage**
4. 找到 `_token` 项并复制其值
5. 在页面中找到 `realUserID` 的值
6. 将两者用 `+` 拼接：`realUserID+_token值`

**Authorization 格式**：
```
Authorization: Bearer realUserID+eyJhbGciOiJIUzI1NiI......
```

**多 Token 配置**（推荐）：
```
Authorization: Bearer TOKEN1,TOKEN2,TOKEN3
```

## 📦 部署方式

### Docker 部署（推荐）

```bash
# 运行容器
docker run -it -d --init \
  --name minimax-free-api \
  -p 8000:8000 \
  -e TZ=Asia/Shanghai \
  zyh-hnu/minimax-free-api:latest

# 查看日志
docker logs -f minimax-free-api

# 停止服务
docker stop minimax-free-api
```

### Docker Compose 部署

创建 `docker-compose.yml`：

```yaml
version: '3'

services:
  minimax-free-api:
    container_name: minimax-free-api
    image: zyh-hnu/minimax-free-api:latest
    restart: always
    ports:
      - "8000:8000"
    environment:
      - TZ=Asia/Shanghai
      - AUTO_DELETE_CHAT=true
```

启动：
```bash
docker-compose up -d
```

### 本地部署

**环境要求**：Node.js >= 18

```bash
# 克隆项目
git clone https://github.com/zyh-hnu/MiniMax-Free-API.git
cd MiniMax-Free-API

# 安装依赖
npm install

# 开发模式
npm run dev

# 生产构建
npm run build
npm start
```

服务启动后访问 http://localhost:8000

## 🔧 环境变量

| 变量名 | 说明 | 默认值 |
|--------|------|--------|
| `AUTO_DELETE_CHAT` | 对话完成后自动删除会话 | `true` |
| `PORT` | 服务端口 | `8000` |
| `HOST` | 服务主机 | `0.0.0.0` |

## 📚 API 文档

### 对话补全

**接口**：`POST /v1/chat/completions`

**请求示例**：
```bash
curl -X POST http://localhost:8000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -d '{
    "model": "hailuo",
    "messages": [
      {"role": "user", "content": "你好"}
    ],
    "stream": false
  }'
```

**响应示例**：
```json
{
  "id": "123456789",
  "model": "hailuo",
  "object": "chat.completion",
  "choices": [{
    "index": 0,
    "message": {
      "role": "assistant",
      "content": "你好！我是海螺AI..."
    },
    "finish_reason": "stop"
  }],
  "usage": {
    "prompt_tokens": 1,
    "completion_tokens": 10,
    "total_tokens": 11
  }
}
```

### 语音合成

**接口**：`POST /v1/audio/speech`

**请求示例**：
```bash
curl -X POST http://localhost:8000/v1/audio/speech \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "tts-1",
    "input": "你好，这是语音测试",
    "voice": "alloy"
  }' \
  --output speech.mp3
```

### 语音识别

**接口**：`POST /v1/audio/transcriptions`

**请求示例**：
```bash
curl -X POST http://localhost:8000/v1/audio/transcriptions \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -F "file=@audio.mp3" \
  -F "model=whisper-1"
```

### 模型列表

**接口**：`GET /v1/models`

## 🔌 客户端接入

### ChatGPT Next Web

```
API URL: http://localhost:8000
API Key: YOUR_TOKEN
Model: hailuo
```

### LobeChat

```
服务商: OpenAI
API Key: YOUR_TOKEN
API 代理地址: http://localhost:8000
```

### Claude Code

```bash
claude config set api_url http://localhost:8000
claude config set api_key YOUR_TOKEN
```

## 📁 项目结构

```
MiniMax-Free-API/
├── src/
│   ├── api/           # API 路由和控制器
│   ├── lib/           # 核心库和工具
│   └── index.ts       # 入口文件
├── configs/           # 配置文件
├── public/            # 静态资源
├── doc/               # 文档图片
├── Dockerfile         # Docker 配置
├── docker-compose.yml # Docker Compose 配置
└── package.json       # 项目配置
```

## 📝 更新日志

### v1.0.1 (2025-02-02)

- ✨ 新增自动删除对话功能，保护用户隐私
- 🎨 优化日志输出格式，添加状态码颜色
- 🔧 修复新注册账号认证问题
- 📚 完善文档和部署说明

### v1.0.0 (2025-01-15)

- 🎉 项目初始发布
- 🤖 支持 MiniMax-M2 系列模型
- 🔄 支持流式输出
- 🗣️ 支持语音合成和识别

## 🤝 贡献指南

欢迎提交 Issue 和 Pull Request！

1. Fork 本仓库
2. 创建特性分支 (`git checkout -b feature/AmazingFeature`)
3. 提交更改 (`git commit -m 'Add some AmazingFeature'`)
4. 推送到分支 (`git push origin feature/AmazingFeature`)
5. 打开 Pull Request

## 📄 许可证

本项目采用 [MIT](LICENSE) 许可证开源。

## 🙏 致谢

- 本项目基于 [LLM-Red-Team/minimax-free-api](https://github.com/LLM-Red-Team/minimax-free-api) 修改而来
- 感谢 MiniMax 提供优秀的 AI 服务

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=zyh-hnu/MiniMax-Free-API&type=Date)](https://star-history.com/#zyh-hnu/MiniMax-Free-API&Date)

---

<p align="center">
  如果这个项目对您有帮助，请给个 ⭐ Star 支持一下！
</p>

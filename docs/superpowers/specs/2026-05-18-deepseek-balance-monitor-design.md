# DeepSeek 余额实时监控桌面小程序 — 设计文档

## 概述

一个基于 Electron 的桌面应用，用于实时监控 DeepSeek API 账户余额，支持多 API Key、余额趋势可视化、自定义刷新频率和余额预警。

## 技术栈

- **Electron** — 桌面应用框架
- **原生 HTML + CSS** — 渲染进程 UI
- **Chart.js** — 余额趋势折线图
- **electron-store** — 本地数据持久化（API Keys、历史数据、设置）
- **node-fetch** — 主进程发起 API 请求

## 架构

```
┌──────────────────────────────────────┐
│           Electron App               │
│  ┌──────────────────────────────┐    │
│  │       Main Process           │    │
│  │  ┌─────────┐ ┌───────────┐  │    │
│  │  │ 定时轮询  │ │ 数据持久化 │  │    │
│  │  │ (fetch)  │ │ (store)   │  │    │
│  │  └─────────┘ └───────────┘  │    │
│  │  ┌─────────┐ ┌───────────┐  │    │
│  │  │ 系统托盘  │ │ 通知推送   │  │    │
│  │  └─────────┘ └───────────┘  │    │
│  └──────────────────────────────┘    │
│              ↕ IPC                    │
│  ┌──────────────────────────────┐    │
│  │      Renderer Process        │    │
│  │  ┌──────────┐ ┌───────────┐  │    │
│  │  │ 仪表盘面板 │ │ 余额趋势图 │  │    │
│  │  │ (数值+%)  │ │ (Chart.js)│  │    │
│  │  └──────────┘ └───────────┘  │    │
│  │  ┌──────────┐ ┌───────────┐  │    │
│  │  │ Key 管理  │ │ 设置面板   │  │    │
│  │  └──────────┘ └───────────┘  │    │
│  └──────────────────────────────┘    │
└──────────────────────────────────────┘
```

## 功能模块

### 1. 主进程 (main.js)

| 功能 | 实现方式 |
|------|----------|
| API 轮询 | `setInterval` + `node-fetch`，调用 `GET https://api.deepseek.com/user/balance`，Bearer Token 认证 |
| 多 Key 管理 | 在 `electron-store` 中维护 Key 列表，轮询时逐个查询 |
| 数据持久化 | `electron-store` 存储 API Keys、历史余额快照 `[{timestamp, balance, currency}]`、用户设置 |
| 系统托盘 | `Tray` 类，支持「显示窗口」「退出」菜单；余额低时图标/文字变化 |
| 通知 | `Notification` API，余额低于阈值时弹出系统通知 |
| IPC 通信 | `ipcMain.handle` 提供 `get-data`、`update-keys`、`update-settings` 等接口 |

### 2. 渲染进程 (renderer/)

| 区域 | 内容 |
|------|------|
| 仪表盘 | 显示当前余额（总余额 / 赠送余额 / 充值余额）、可用状态、当前 Key 名称 |
| 趋势图 | Chart.js 折线图，默认展示最近 24 小时余额变化 |
| Key 管理 | 添加 / 删除 API Key，下拉切换当前查看的 Key |
| 设置 | 轮询间隔（秒）、余额预警阈值（元） |

### 3. 数据流

```
定时器触发 → main process fetch API → 解析 { is_available, balance_infos }
  → 追加历史数据到 electron-store
  → ipcMain 通知 renderer
  → renderer 更新 DOM + Chart.js
```

### 4. 安全

- `contextIsolation: true`，`nodeIntegration: false`
- API Key 仅在 main process 中使用
- Renderer 通过 IPC 获取数据，不直接访问文件或网络

## 文件结构

```
deepseek-balance-monitor/
├── package.json
├── main.js                  # 主进程入口
├── preload.js               # contextBridge 暴露安全 API
└── renderer/
    ├── index.html           # 主界面
    ├── style.css            # 样式
    └── app.js               # UI 交互 + Chart.js
```

## 开发计划

1. 初始化项目：`npm init` + 安装依赖
2. 编写 `main.js`：窗口、系统托盘、IPC handlers、定时轮询
3. 编写 `preload.js`：暴露安全 API
4. 编写 `renderer/index.html` + `style.css` + `app.js`：仪表盘 UI 和图表
5. 测试：启动应用，验证多 Key 切换、刷新、通知
6. 打包：使用 electron-builder 打包为可分发应用

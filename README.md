# Pi 学习手册

面向 JavaScript 基础较弱读者的 Pi、Agent 开发与 Node 全栈中文教程。

在线站点：<https://wrm244.github.io/pi-learning-manual/>

## 本地运行

```bash
pnpm install --frozen-lockfile
pnpm run dev
```

构建与预览：

```bash
pnpm run check
pnpm run build
pnpm run preview
```

### 三条路线，按你的起点选

| 路线 | 适合 | 大致顺序 |
|---|---|---|
| A 零基础完整路线 | JavaScript 基础较弱 | `docs/guide/10-*` → `20-*` → `40-*` → `50-*` → `70-*` → 实战 |
| B 先懂 Agent 再补基础 | 已写过一些 JS | 第 5、40–46 章建立心智模型，再回头补 10–29 章 |
| C 只读 Pi 源码 | 想直接读实现 | 第 1、3、50–61、86 章，按调用链而非目录顺序 |

每条路线都建议先跑一次第 2 章的开发环境，再用第 80 章的 fake model 小程序验证控制流；没有模型凭证也能走完全部示例。

### 读正文时保持这三件事

**先看类型与事件，再看实现**：Pi 的接口、事件和 Session entry 都由类型定义约束，先读字段形状再读函数。

**用最小输入复现**：调试时把完整会话缩到一两条消息，用 stdout/stderr 分离、事件日志和落盘文件做证据。

**区分教学与生产**：第 88、89 章是刻意简化的骨架；幂等、持久化、背压与权限边界需要在真实项目里补齐。

## 目录

- `docs/guide/`：90 章正文
- `docs/.vitepress/`：VitePress 配置与主题
- `docs/public/`：静态资源
- `.github/workflows/deploy.yml`：GitHub Pages 部署

正文中的流程图、时序图、状态图和架构图统一使用 Mermaid。

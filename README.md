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

## 目录

- `docs/guide/`：79 章正文
- `docs/.vitepress/`：VitePress 配置与主题
- `docs/public/`：静态资源
- `.github/workflows/deploy.yml`：GitHub Pages 部署

正文中的流程图、时序图、状态图和架构图统一使用 Mermaid。

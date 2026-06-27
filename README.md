# PDF Compiler / PDF Editor

一个浏览器端 PDF 编辑器，支持本机选择 PDF、页面管理和基础批注编辑。

## 功能

- 打开本机 PDF 文件
- 删除页、复制页、上移/下移页、旋转页
- 插入空白页、插入其他 PDF 的指定页码范围
- 用其他 PDF 的指定页替换当前页
- 添加文字、图片、遮盖、高亮、矩形框、画笔
- 快速保存、另存为、下载副本

## 网页部署

这是静态前端项目，可直接部署到 GitHub Pages、Vercel、Netlify 或任意静态服务器。

部署到静态网页后：

- `打开 PDF`、编辑、`下载副本` 可直接使用。
- `快速保存` 会优先尝试本地服务；静态部署下没有后端时会自动回退到浏览器下载。
- 中文文字保存依赖 `vendor/NotoSansSC.otf`，已随仓库提供。

## 本地运行

直接用 Python 启动本地服务：

```powershell
cd D:\Codex\PDF_compiler
python server.py
```

然后打开：

```text
http://127.0.0.1:8765/
```

本地服务模式下，`快速保存` 会写入 `outputs/`，`另存为` 会弹出 Windows 保存窗口。

## 目录

- `index.html`：页面入口
- `app.js`：PDF 编辑器逻辑
- `style.css`：界面样式
- `server.py`：可选本地保存服务
- `vendor/`：浏览器端 PDF 库和中文字体

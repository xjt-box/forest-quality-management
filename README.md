# 森林质量提升项目管理

面向森林经营方案与作业设计的本机演示项目。前端使用 React、TypeScript 和 Vite，后端使用 Node.js 和 SQLite。可展示项目建档、资料接入、GIS 数据检查、方案和概算、评审记录及成果导出。

## Windows 本机运行

安装 Node.js 24。首次运行在仓库根目录打开 PowerShell：

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\start-demo.cmd
```

前端构建完成后，也可以双击 `start-demo.cmd` 启动。

打开 [森林质量提升项目管理](http://127.0.0.1:8196/forest-quality/)。使用「项目建档」新建一个演示项目。程序首次启动时创建本地 SQLite 数据库。合成输入在 [后端测试样例](backend/tests/fixtures) 中，可参考项目档案、CSV 小班和 Markdown 任务书。

## 可选能力

- GIS 矢量和地形处理依赖 GDAL 或 QGIS 命令行工具。可用 PATH 或 `FOREST_QUALITY_OGRINFO_BIN`、`FOREST_QUALITY_OGR2OGR_BIN`、`FOREST_QUALITY_GDALINFO_BIN`、`FOREST_QUALITY_GDALWARP_BIN` 等变量指定。
- 报告制图和 DOCX 生成使用 Python。可安装 `backend/requirements.txt` 与 `backend/requirements-report.txt`。部分文档转换还需要 LibreOffice、Poppler 或 Pandoc 和 XeLaTeX，具体取决于文件类型与导出路径。
- 模型复核使用可选的 OpenAI 兼容服务。设置 `FOREST_QUALITY_MODEL_BASE_URL`、`FOREST_QUALITY_MODEL_API_KEY` 和 `FOREST_QUALITY_MODEL_NAME` 后重启。示例变量见 [backend/.env.example](backend/.env.example)，该文件供参考，启动脚本读取当前进程环境变量。
- 在线卫星底图依赖来源服务和网络。演示包保留项目小班边界显示与在线底图入口。历史影像缓存、第三方行政边界缓存和真实工区资料保存在原档案中。

## 验证

```powershell
npm.cmd --prefix backend run check
node --test backend/tests/manual-mu-budget.test.mjs backend/tests/project-area-budget.test.mjs backend/tests/report-survey.test.mjs
npm.cmd --prefix backend run test:static
npm.cmd --prefix backend run test:routes
npm.cmd --prefix backend run test:auth
```

`backend/tests/` 也包含需要本机 GIS、文档工具或模型配置的集成测试。默认演示服务仅监听本机。

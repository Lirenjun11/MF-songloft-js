# MFAdapter — Songloft Plugin

**MFAdapter** 是一个 [Songloft](https://songloft.app) 插件，它作为一个运行时适配器，直接在 Songloft 的 QuickJS 沙箱环境中运行。

## 开发

```bash
# 安装依赖
npm install

# 启动开发服务器（热更新）
npm run dev

# 构建
npm run build
```

## 界面适配

插件页（`static/`）不自己定义配色，全部跟随宿主注入的令牌，因此默认主题、六种内置配色和任意 `.songloft-theme` 主题包下都能自动一致：

| 令牌来源 | 用途 |
|---|---|
| `theme.css` 的 `--md-*` | M3 色板（亮/暗）、`--md-radius-*` 圆角刻度、`--md-shadow-*` 阴影 |
| `common.js` 下推的 `--sl-theme-*` | 主题包的 `cardRadius` / `controlRadius`、播放器渐变、玻璃材质 |
| `components.css` | 公共 `.card` / `.btn` / `.chip` / `.switch` 形制（插件按其尺寸对齐） |

版式对齐宿主新版播放器：分段胶囊标签页、图标化分区标题、16px 圆角卡片；底部播放条参照飞牛音乐做成居中悬浮胶囊（左 上一首/播放/下一首，中 封面+歌名，右 工具图标，底沿细进度），窄屏收成迷你胶囊并把工具区收起。

嵌入宿主 Tab 时（`?embed` → `html.embed`）会压缩页头留白。播放条在嵌入态照常显示：开启「宿主播放器接管」后，它就是宿主播放状态的镜像控制面（进度、播放模式、音量、歌词页、播放列表都挂在上面）。

## 技术栈

- **TypeScript** — 核心逻辑
- **@songloft/plugin-sdk** — Songloft 插件 SDK
- **QuickJS** — 沙箱运行时环境
- **原生 JS** — Web 管理界面（无框架依赖）

## 免责声明

本项目仅供个人学习与技术研究，禁止商用。音源脚本、歌曲、歌词、封面和平台数据的版权归其各自权利人所有。用户须自行确认使用行为符合当地法律、平台条款和版权要求，并自行清除使用过程中产生的版权数据。项目维护者不提供、不托管、不推荐任何第三方音源脚本，也不对第三方脚本或数据的可用性、安全性、合法性负责。

## 许可

MIT

License
Apache-2.0

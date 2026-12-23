# 微信小程序 & 微信云开发配置指南

本仓库同时支持 **Web 端（GitHub Pages）** 与 **原生微信小程序（`miniprogram/` + `cloudfunctions/`）**，共享 `shared/core.js` 与 `data/`。

## 1. 一次修改、双端同步命令
```bash
# 同步共享算法与数据到微信小程序目录
python scripts/sync_release.py

# 同步并同时推送 Web 端更新到 GitHub Pages
python scripts/sync_release.py --push-web
```

## 2. 微信开发者工具导入步骤
1. 打开微信开发者工具，选择 **导入项目**，目录选 `d:\游戏制作\china-weather-map`。
2. 在 `project.config.json` 中将 `appid` 改为你的小程序 AppID（可在 `https://mp.weixin.qq.com/` 开发管理 → 开发设置查看）。
3. 点击顶部 **「云开发」** 开通微信云开发环境，把环境 ID 填入 `miniprogram/config.js` 的 `cloudEnvId`。
4. 在云开发控制台 → **数据库** 中新建 3 个集合（权限设为「仅创建者及管理员可写，所有用户可读」或「仅云函数可读写」）：
   - `weather_cache`（3 小时单点气象缓存）
   - `spot_guides`（山峰百科永久缓存 + 动植物与防AI核验实拍图周更缓存）
   - `system_cache`（每日定时任务生成的全国 206 点气象快照）
5. 在开发者工具左侧右键 `cloudfunctions/` 下 4 个云函数，分别点击 **「上传并部署：云端安装依赖」**：
   - `weatherProxy`（可选环境变量：`QWEATHER_KEY`、`CAIYUN_TOKEN`）
   - `poiSearch`（推荐配置环境变量：`TENCENT_MAP_KEY` 腾讯位置服务 Key）
   - `spotEncyclopedia`（无需 Key，开箱即用）
   - `scheduledRefresh`（上传后在云开发控制台点击 **更新触发器**，启用每日 06:00/18:00 气象刷新 + 每周一 04:00 生态与实拍图周更）

## 3. 开通微信流量主广告变现
当累计 UV 达到 500 后，在微信公众平台（`mp.weixin.qq.com`）开通 **流量主**，创建 Banner 广告位与激励式视频广告位，将 `adUnitId` 填入 `miniprogram/config.js` 并将 `ads.enabled` 设为 `true` 即可上线变现。

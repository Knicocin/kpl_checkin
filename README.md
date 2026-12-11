# kpl_checkin

开盘啦（Kaipanla）每日积分任务 Quantumult X 自动签到与任务脚本。

## 支持的每日积分任务

- **登录签到**：+10~50 积分（连续签到递增）
- **使用 3 个功能**：+20 积分（自动补齐至 3/3）
- **分享文章/明天炒什么**：+50 积分
- **留言评论或点赞**：+80 积分（自动拉取最新龙虎榜评论并点赞未赞评论）

## Quantumult X 配置步骤

### 1. 添加自动捕获凭据的重写引用
1. 打开 Quantumult X → **Settings（风车）→ Rewrite → Resource** → 点击 `+` 添加：
   ```text
   https://raw.githubusercontent.com/Knicocin/kpl_checkin/main/kpl_checkin.conf
   ```
   > 如果此前添加了临时的 `kpl_capture.conf`，请将其关闭或删除。
2. 确认已开启 **Rewrite** 与 **MitM**（且已在系统设置中信任 QX 证书）。
3. 打开一次 **开盘啦 App**，看到通知 **「开盘啦每日积分 - 获取凭据成功」** 即可（之后凭据未变化时保持静默，不会重复弹窗；若以后登录态过期，重新打开一次 App 即会自动刷新）。

### 2. 添加每日定时任务
在 Quantumult X → **Settings（风车）→ Profile → Edit**，在 `[task_local]` 下添加（示例为每天 08:05 自动执行，可按需修改时间）：

```ini
[task_local]
5 8 * * * https://raw.githubusercontent.com/Knicocin/kpl_checkin/main/kpl_checkin.js, tag=开盘啦每日积分, enabled=true
```

保存后，可以在定时任务列表里手动点一次运行，立即测试并查看通知结果。

## 调试抓包工具（备用）

仓库同时保留了脱敏抓包脚本 `kpl_capture.js` 与 `kpl_capture.conf`，仅在后续接口变更需要重新分析时使用，平时保持关闭。

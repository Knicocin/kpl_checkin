# kpl_checkin

开盘啦每日积分任务 Quantumult X 脚本仓库。

## 阶段一：临时抓包（获取每日积分任务接口）

在 Quantumult X 中添加远程重写引用即可一键启用，无需手动复制本地脚本：

1. 打开 Quantumult X → **重写 → 引用** → 点击右上角 `+`
2. 填入重写资源链接：
   ```text
   https://raw.githubusercontent.com/Knicocin/kpl_checkin/main/kpl_capture.conf
   ```
3. 确认已开启 **重写** 与 **MitM**（且已在系统设置中信任 QX 根证书）。
4. 清空 QX 日志，打开 **开盘啦 App → 每日积分任务**，依次完成并领取需要自动化的任务。
5. 复制 QX 日志中包含 `★[KPL-TASK]` 或 `[KPL-CAP]` 的输出（敏感字段已自动脱敏）。
6. 抓完后在「重写 → 引用」中关闭该订阅即可。

# Debug Session: dsh-api-timeouts
- **Status**: [OPEN]
- **progress_status**: analyzed（等待用户决定是否修复）
- **Issue**: DeepSeek Harness (dsh) 调用 `https://api.beichenapi.com/v1` 长期超时重试；curl 显式经本地 sing-box 正常，但启用 Windows PAC 后 dsh 仍未改善。本轮只诊断，不实施修复。
- **PROJECT_ROOT**: `c:\Projects\my-website\glittery-manatee-38c659`
- **Evidence Source**: HTTP Debug Server + Windows TCP 运行时状态 + dsh 进程检查 + curl 对照请求
- **Evidence Directory**: `C:\Users\66386\AppData\Local\Temp\trae-debug\glittery-manatee-38c659\dsh-api-timeouts`
- **Debug Server**: http://127.0.0.1:7777/event
- **Log File**: `C:\Users\66386\AppData\Local\Temp\trae-debug\glittery-manatee-38c659\dsh-api-timeouts\trae-debug-log-dsh-api-timeouts.ndjson`

## Reproduction Steps
1. 保持 dsh desktop / `--profile qqbot` 运行并调用已配置的 beichenapi 模型。
2. 记录 dsh 错误阶段、对应进程 TCP 远端、sing-box 同时段日志。
3. 对比显式直连与显式经 `127.0.0.1:2080` 的相同 HTTP 请求。

## Existing Evidence
- 2026-11-23 对 `https://api.beichenapi.com/v1` 各测 5 次：直连 4 次 10 秒连接超时，1 次 7.405605 秒收到 HTTP 404；隧道 5 次均收到 HTTP 404，总耗时 0.656078–0.867230 秒。
- Windows `AutoConfigURL=http://127.0.0.1:17890/proxy.pac`，PAC 含 `beichenapi.com`，sing-box 监听 `127.0.0.1:2080`。
- dsh 主程序为 Electron，且另有 Node/Electron 主机进程运行 `--profile qqbot`；当前 shell 无 `HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY`、`NODE_USE_ENV_PROXY`，WinHTTP 为直接访问。

## Hypotheses & Verification
| ID | Hypothesis | Likelihood | Effort | Evidence |
|----|------------|------------|--------|----------|
| A | dsh 的 Node 模型请求未读取 Windows PAC，仍直连 API | High | Low | **CONFIRMED**：NDJSON L1-L3，PID 28692 直连 199.127.63.248:443，三条连接持续 SynSent，本地 2080 连接始终为 0 |
| B | dsh 的 Electron 网络服务未应用或刷新 PAC | Medium | Low | **REJECTED（当前路径）**：NDJSON L7，API 连接属于 `@deepseek-ai/dsh-desktop-host` PID 28692，而非 Electron Network Service PID 51124 |
| C | 实际模型流式请求在 Azure 隧道中中断，短 GET 无法暴露 | Medium | Medium | **INCONCLUSIVE**：未使用用户密钥做流式 POST；但当前 dsh 请求根本未进入隧道，不能解释现有直连 SynSent |
| D | 超时发生在生成/读取阶段，而非 TCP/TLS 连接阶段 | Medium | Low | **REJECTED**：NDJSON L2-L3 直接观察到 TCP SynSent；L5 直连 5 次有 4 次连接超时 |
| E | 中转站按账户、模型或上游线路限流，并非本机网络 | Low | Medium | **REJECTED（首要根因）**：TCP 建连失败发生在账户/模型请求之前；L6 显式隧道 5 次均快速收到源站 HTTP 响应 |

## Log Evidence
- NDJSON L1（23:35:05）：dsh PID 28692 与 199.127.63.248:443 有一条 Established，本地隧道连接数为 0。
- NDJSON L2-L3（23:35:09、23:35:14）：同一进程三条新连接持续 SynSent，本地隧道连接数仍为 0。
- NDJSON L4：Windows PAC 已启用；诊断 shell 无代理环境变量、WinHTTP 为 Direct。该环境证据不直接代表 dsh 进程环境，NDJSON L8 已记录此边界；dsh 未走隧道由 L1-L3 的 TCP 连接直接证明。
- NDJSON L5：直连基线 5 次中 4 次 10 秒连接超时，成功一次耗时 7.405605 秒。
- NDJSON L6：显式隧道基线 5 次均收到 HTTP 404，总耗时 0.656078–0.867230 秒。
- NDJSON L7：API 连接由 dsh-desktop-host 进程拥有，不是 Chromium/Electron 网络服务。
- sing-box 日志级别为 warn，当前文件为空，故不以“日志无域名记录”作为证据。

## Verification Conclusion
根因由两层组成：本机到 `api.beichenapi.com`（199.127.63.248）的直连路由高丢包/高延迟；dsh 的 Node 主机请求不遵循 Windows WinINet PAC，且实际未使用本地隧道，所以上一轮 PAC 配置没有覆盖 dsh。其他用户若直连路由正常，自然不会遇到同样问题。本轮未修改任何 dsh、sing-box、PAC 或系统代理配置。

## Final Evidence Gate
- **Evidence Sources**: `trae-debug-log-dsh-api-timeouts.ndjson` L1-L7；Windows `Get-NetTCPConnection`；dsh PID/命令行；既有 curl 对照结果。
- **progress_status**: analyzed
- **Hypothesis Conclusions**: A CONFIRMED；B REJECTED；C INCONCLUSIVE；D REJECTED；E REJECTED as primary cause。

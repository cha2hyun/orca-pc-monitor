# PC Monitor

English · [한국어](README.ko.md) · [Download ZIP](https://github.com/cha2hyun/orca-pc-monitor/archive/refs/heads/main.zip)

See **CPU, GPU and RAM** in the Orca status bar while you work. Start with this computer, add one Windows PC over SSH, or watch both side by side. The default refresh interval is **5 seconds**.

<img src="docs/cover.png" width="720" alt="Illustration of the compact display. Local terminal icon with CPU 12%, GPU 32%, RAM 50%. Remote cylinder icon with CPU 23%, GPU 61%, RAM 68%.">

The two entries are stacked here for readability. In Orca the local PC comes first, followed by the remote PC. All names and readings in the examples are fictional.

## Install

Use the **Orca desktop app 1.4.248 or later**. Local monitoring works on macOS, Windows and Linux without a separate account, API key or SSH setup. The plugin controls are in Korean. The steps below include the labels you'll see.

**Community catalog** — Open **Settings → Plugins**, turn plugins on if needed and search for **PC Monitor** or **PC 모니터**. Check that the publisher is **cha2hyun**, then choose **Install** and review the access request. If the listing hasn't appeared yet, use the ZIP.

### Install from a ZIP without a GitHub login, Git or a terminal

1. [Download the latest ZIP from main](https://github.com/cha2hyun/orca-pc-monitor/archive/refs/heads/main.zip). This contains the current source, which can be newer than the catalog version.
2. Extract the ZIP. On Windows, right-click it and choose **Extract All**. On macOS, double-click it if your browser hasn't already expanded it.
3. Open the extracted folder, usually `orca-pc-monitor-main`. Find the folder that directly contains `orca-plugin.json`. If you see another folder inside, open that first.
4. In Orca, open **Settings → Plugins → Add plugin → From a folder…**. Select that folder or enter its full path, then choose **Install**.
5. Review the [full access request](#access-and-privacy). Approve only if you trust the source. Check that PC Monitor is enabled under **Installed**. The first reading appears in the bottom bar after two samples.

<details>
<summary>Optional command-line installation</summary>

From the folder containing `orca-plugin.json`, run `orca plugin install .` on macOS or Windows. If Orca asks for approval, review the permissions and run the exact command it shows with `--approve`.

</details>

### Updates and switching installation methods

A folder install uses `local.pc-monitor`. A Community or Git install from this repository uses `cha2hyun.pc-monitor`. Each ID has its own settings and permissions. If you switch, note your choices first, disable the unused copy in **Installed** and check the settings in the new copy. Removing a copy can delete its saved data.

For a folder install, download and extract a fresh ZIP, then install from that folder again. For catalog updates, see **Settings → Plugins → Updates**. Enabled catalog plugins can receive automatic updates with previously approved access. Check **⋯ → Update plugins automatically** if you prefer to review each version. [Orca installation and update guide](https://orca.dev/docs/plugins/overview)

## Set up the status bar

Click a reading to open **PC 모니터** in the right sidebar. You can also select the panel there or run **PC 모니터: 설정 열기** in the command palette. The same settings are available under **Settings → Plugins**.

| In the panel | What to do |
| --- | --- |
| 연결과 경고 → 측정 대상 | Choose **내 PC만** (local, default), **원격 PC만** (remote) or **둘 다** (both). For remote monitoring, enter the [SSH alias](#optional-remote-windows-pc). Click **연결·경고 저장** to save. |
| 새로고침 간격 | Choose 2, 5, 10, 30 or 60 seconds to apply immediately. For any whole number from 2 to 300, choose **직접 입력** and click **간격 적용**. The new interval starts with the pending sample and keeps the connection open. |
| 상태바 표시 → PC 구분 | Choose **PC 이름** (name), **아이콘** (icon) or **숨김** (hide). Preview your choices, then click **표시 저장**. |
| 연결과 경고 → 경고 기준 | CPU or RAM at **80%** triggers a warning and **90%** triggers danger by default. Change either threshold from 1 to 100. The same limits apply to each PC independently. GPU does not affect the color. |

Hover over a reading to see the PC name, sample time, CPU, GPU, RAM and any available WSL share, even for hidden metrics. For example, choose **간결** (compact) and then **PC 이름** to show two named entries on one line.

```text
Laptop CPU 12% · GPU 32% · RAM 50%    Studio CPU 23% · GPU 61% · RAM 68%
```

### Display presets

These are examples for a single remote PC. Brackets stand for monochrome icons.

| Preset | Example |
| --- | --- |
| 전체 · Full (default) | `[activity] Studio CPU 40% · GPU 27% · RAM 24.3/64.0 GB (38%)` |
| 간결 · Compact | `[cylinder] CPU 40% · GPU 27% · RAM 38%` |
| 아이콘 · Icons | `[cylinder] [gauge] 40% · GPU 27% [layers] 24.3/64.0 GB (38%)` |
| CPU만 · CPU only | `CPU 40%` |
| 최소 · Minimal | `[cylinder]` |

- Choose individual metrics and label styles (text, icons or hidden). RAM can show `38%`, `24.3 GB`, `24.3/64.0 GB`, `24.3 GB (38%)` or all three values. GPU on **Auto** appears when both CPU and RAM are visible. You can override it.
- A terminal marks the local PC and a cylinder marks the remote one. With two PCs, hiding the identifiers shows these icons so the entries stay distinct. Long names are shortened. Matching names get local and remote prefixes.
- The default is the computer name. Set **원격 PC 표시 이름** to override the remote label (up to 20 characters). Before the name is available, the SSH host can appear.
- Orca allows eight status bar items per plugin. With icon labels, GPU shares the CPU item or uses a bar chart when CPU is hidden. Hiding everything for one PC leaves a clickable activity icon.
- **표시 기본값 복원** resets only the display. Display changes leave the connection, interval and thresholds intact.

## Optional remote Windows PC

You need an SSH client on the Orca computer, a Windows account with an accessible SSH server, and permission to run Windows PowerShell and read performance counters. **No additional monitoring agent or Orca installation is needed on the remote PC.** Orca server pairing alone does not supply these readings.

1. Use a trusted SSH configuration with a simple alias such as `studio-pc`. Set up the account, port and non-interactive authentication there. Verify the host key separately on first connection. The plugin won't accept a new key or prompt for a password.
2. If you need to test the connection, run `ssh studio-pc hostname` in a terminal using your own alias. It should finish without prompting. This step applies only to remote setup.
3. In **연결과 경고**, select **원격 PC만** or **둘 다**, enter your alias in **SSH 호스트**, optionally set the display name, then click **연결·경고 저장**.

An SSH connection to WSL can also work if it can start Windows PowerShell. The readings cover the whole Windows host. Remote macOS and Linux machines are unsupported.

**If the connection drops**, stale readings disappear and the affected entry shows `Offline`. Local readings continue in dual mode. Retries back off through 2, 5, 10, 20 and 30 seconds. Authentication problems, host key checks, missing programs and unsupported targets retry every five minutes. After resolving the cause, click **다시 연결** to retry immediately.

## Access and privacy

- **`trusted-worker`** gives a Node.js worker full access as your OS user. It reads system counters, runs platform tools and can open its settings panel through the Orca CLI. **`settings:own`** saves this plugin's preferences, including the SSH target and display name. A saved target can remain when you switch back to local mode.
- Remote mode uses the system SSH client and existing authentication. The host is checked and passed as a separate argument. Display names never become commands. SSH forwarding, connection sharing and local commands are disabled for this session. Use only aliases and SSH configurations you trust.
- The plugin sends a fixed [PowerShell probe](worker/probe.ts) over SSH, keeps one connection open and asks for a sample at each interval. The remote name and counters return over SSH to Orca. The probe ends when the connection closes. The plugin does not collect passwords or private keys, send readings to third parties, or write names, readings or raw SSH errors to its logs.
- **Before sharing your screen**, check the panel and tooltips. They can reveal the actual computer name and the panel can show the SSH target even when the status bar uses icons or a nickname.

## How readings work

CPU is averaged between samples. A shorter interval follows spikes more closely. Other tools can show different numbers because their sampling windows differ. GB here means 1,024³ bytes.

| Platform | CPU | Used RAM |
| --- | --- | --- |
| Windows builds before 26100 | [Processor Utility](https://learn.microsoft.com/troubleshoot/windows-client/performance/cpu-usage-exceeds-100), capped at 100%, with Processor Time as fallback | Total minus available |
| Windows build 26100 and later | Processor Time | Total minus available |
| macOS | Busy time across all cores | App, wired and compressed memory from `vm_stat` |
| Linux | Busy time across all cores | `MemTotal` minus `MemAvailable` from `/proc/meminfo` |

- **GPU** shows utilization, independent of video memory use. Windows combines process time for each GPU engine across two samples and shows the [busiest engine](https://devblogs.microsoft.com/directx/gpus-in-the-task-manager/). macOS uses the highest device utilization reported by `ioreg`. On Linux, unsupported drivers, insufficient permissions or slow responses, GPU shows **—** while CPU and RAM continue to update.
- **Windows** can require membership in Performance Monitor Users. Constrained PowerShell can prevent sampling. Processor Utility reflects clock speed. Time-based counters may undercount WSL2 activity, and a direct comparison with Task Manager on Windows 11 24H2 hasn't been verified.
- **WSL** figures are part of the Windows total. Memory includes cache. The CPU share is an estimate and may be missing if access is restricted or several VMs are running. When WSL is off, the breakdown disappears.
- If macOS frequently shows a memory warning, adjust the threshold. If readings seem frozen after repeated worker failures, check the timestamp in the tooltip.

## Development

```sh
orca plugin types .
orca plugin test .
orca plugin check .
```

Tests use a fake SSH client. The local sampling test reads the host's real counters. A separate TypeScript check needs Node.js type declarations alongside the generated Orca types.

[MIT License](LICENSE) · Copyright © 2026 cha2hyun

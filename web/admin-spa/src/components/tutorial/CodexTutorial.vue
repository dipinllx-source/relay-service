<template>
  <div class="tutorial-section">
    <!-- 适配版本 -->
    <div
      class="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 dark:border-green-500/40 dark:bg-green-950/30 sm:mb-6 sm:p-4"
    >
      <h6 class="mb-2 font-medium text-green-800 dark:text-green-300">✅ 适配版本</h6>
      <ul class="space-y-1 text-sm text-green-700 dark:text-green-300">
        <li>
          • <strong>Codex CLI：{{ verifiedVersions.cli }}</strong
          >（{{ verifiedVersions.date }}
          实测通过；下方配置模板兼容 0.162 及以上版本）
        </li>
        <li>
          • <strong>Codex Desktop（macOS）：{{ verifiedVersions.desktop }}</strong
          >（{{ verifiedVersions.desktopBuild }}；第 4 步 Shim 于
          {{ verifiedVersions.date }} 在该版本实测通过，含 Fast 闪电标、模型选择器与原生生图）
        </li>
        <li>
          • <strong>Codex Desktop（Windows）：{{ verifiedVersions.desktopWindows }}</strong
          >（{{ verifiedVersions.desktopWindowsBuild }}；第 4 步 Windows Shim 于
          {{ verifiedVersions.windowsDate }} 在该版本实测：Desktop 经 Shim 启动
          app-server，账号身份映射与 priority 档位生效）
        </li>
        <li>
          • <strong>中转服务：{{ verifiedVersions.date }} 及之后版本</strong>（需包含
          <code class="rounded bg-green-100 px-1 dark:bg-green-900"
            >/openai/chatgpt-access-token</code
          >
          与
          <code class="rounded bg-green-100 px-1 dark:bg-green-900"
            >/openai/chatgpt-rate-limits</code
          >
          两个只读接口，第 4 步依赖它们）
        </li>
        <li>
          • 其他版本未经实测：Desktop 更新后若出现模型加载卡住或启动异常，先重新下载第 4 步的两个
          Shim 文件并重启 Desktop；仍异常则按第 4 步注意事项关闭 Shim 排查
        </li>
        <li>
          • <strong>中转服务早于上述日期时不要启用第 4 步</strong>：缺少两个只读接口会使 Desktop
          模型选择器卡在"正在加载模型…"；如已启用，请关闭 Shim 后重启 Desktop
        </li>
      </ul>
    </div>

    <!-- 第一步：安装 Node.js -->
    <NodeInstallTutorial :platform="platform" :step-number="1" tool-name="Codex" />

    <!-- 第二步：安装 Codex CLI -->
    <div id="tut-step-install" class="mb-4 sm:mb-6">
      <h4
        class="mb-3 flex items-center text-lg font-semibold text-gray-800 dark:text-gray-300 sm:mb-4 sm:text-xl"
      >
        <span
          class="tutorial-step-marker mr-2 flex h-6 w-6 items-center justify-center rounded-full bg-green-500 text-xs font-bold text-white sm:mr-3 sm:h-8 sm:w-8 sm:text-sm"
          >2</span
        >
        安装 Codex CLI
      </h4>

      <div
        class="mb-4 rounded-xl border border-green-100 bg-gradient-to-r from-green-50 to-emerald-50 p-4 dark:border-green-500/40 dark:from-green-950/30 dark:to-emerald-950/30 sm:mb-6 sm:p-6"
      >
        <h5
          class="mb-2 flex items-center text-base font-semibold text-gray-800 dark:text-gray-200 sm:mb-3 sm:text-lg"
        >
          <i class="fas fa-download mr-2 text-green-600" />
          官方 npm 安装
        </h5>
        <p class="mb-3 text-sm text-gray-700 dark:text-gray-300 sm:mb-4 sm:text-base">
          {{ platform === 'windows' ? '打开 PowerShell' : '打开终端' }}，运行以下命令安装 OpenAI
          Codex CLI：
        </p>
        <div class="tutorial-command-box mb-4">
          <div class="mb-2"># 全局安装 Codex CLI</div>
          <div class="whitespace-nowrap text-gray-300">npm install -g @openai/codex</div>
        </div>

        <template v-if="platform === 'macos'">
          <p class="mb-3 text-sm text-gray-700 dark:text-gray-300">
            macOS 用户也可以使用 Homebrew 安装：
          </p>
          <div class="tutorial-command-box mb-4">
            <div class="whitespace-nowrap text-gray-300">brew install --cask codex</div>
          </div>
        </template>

        <div
          class="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-950/30 sm:p-4"
        >
          <h6 class="mb-2 text-sm font-medium text-amber-800 dark:text-amber-300 sm:text-base">
            中国大陆网络环境（可选）
          </h6>
          <p class="mb-3 text-xs text-amber-700 dark:text-amber-300 sm:text-sm">
            如果访问 npm 官方仓库较慢或超时，可以临时使用 npmmirror 镜像安装。镜像不是 OpenAI 或 npm
            官方源，建议只在安装时临时指定，安装完成后继续使用官方源。
          </p>
          <div class="tutorial-command-box mb-4">
            <div class="mb-2"># 方法一：本次安装临时使用镜像（推荐）</div>
            <div class="whitespace-nowrap text-gray-300">
              npm install -g @openai/codex --registry=https://registry.npmmirror.com
            </div>
          </div>

          <p class="mb-3 text-xs text-amber-700 dark:text-amber-300 sm:text-sm">
            如果你经常需要使用镜像，也可以临时切换 npm registry，安装完成后再恢复官方源：
          </p>
          <div class="tutorial-command-box">
            <div class="mb-2"># 方法二：切换 npm registry 后安装，再恢复官方源</div>
            <div class="whitespace-nowrap text-gray-300">
              npm config set registry https://registry.npmmirror.com
            </div>
            <div class="whitespace-nowrap text-gray-300">npm install -g @openai/codex</div>
            <div class="whitespace-nowrap text-gray-300">
              npm config set registry https://registry.npmjs.org/
            </div>
          </div>

          <ul class="mt-3 space-y-1 text-xs text-amber-700 dark:text-amber-300 sm:text-sm">
            <li>• 如果提示包不存在或二进制缺失，请等待镜像同步完成后重试</li>
            <li>• 如果仍然失败，优先恢复官方源后再执行官方安装命令</li>
          </ul>
        </div>

        <div
          class="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-500/40 dark:bg-blue-950/30 sm:p-4"
        >
          <h6 class="mb-2 text-sm font-medium text-blue-800 dark:text-blue-300 sm:text-base">
            平台提示
          </h6>
          <ul class="space-y-1 text-xs text-blue-700 dark:text-blue-300 sm:text-sm">
            <template v-if="platform === 'windows'">
              <li>• 建议使用 PowerShell；如果项目依赖 Linux 工具链，也可以在 WSL2 中使用</li>
              <li>• 如果遇到全局安装权限问题，以管理员身份运行 PowerShell 后重试</li>
            </template>
            <template v-else-if="platform === 'macos'">
              <li>• 不建议使用 sudo 安装全局 npm 包</li>
              <li>• 如果遇到权限问题，优先使用 nvm 或 Homebrew 方式安装</li>
            </template>
            <template v-else>
              <li>• 使用 nvm 安装的 Node.js 可以避免 sudo</li>
              <li>• WSL2 用户请在 Linux 子系统中运行安装和启动命令</li>
            </template>
          </ul>
        </div>
      </div>

      <!-- 验证安装 -->
      <div
        class="rounded-lg border border-green-200 bg-green-50 p-3 dark:border-green-500/40 dark:bg-green-950/30 sm:p-4"
      >
        <h6 class="mb-2 font-medium text-green-800 dark:text-green-300">验证 Codex CLI 安装</h6>
        <p class="mb-3 text-sm text-green-700 dark:text-green-300">
          安装完成后，输入以下命令检查是否安装成功：
        </p>
        <div class="tutorial-command-box">
          <div class="whitespace-nowrap text-gray-300">codex --version</div>
        </div>
        <p class="mt-2 text-sm text-green-700 dark:text-green-300">
          如果显示版本号，说明 Codex CLI 已经成功安装。
        </p>
      </div>
    </div>

    <!-- 第三步：配置 Codex -->
    <div id="tut-step-config" class="mb-4 sm:mb-6">
      <h4
        class="mb-3 flex items-center text-lg font-semibold text-gray-800 dark:text-gray-300 sm:mb-4 sm:text-xl"
      >
        <span
          class="tutorial-step-marker mr-2 flex h-6 w-6 items-center justify-center rounded-full bg-indigo-500 text-xs font-bold text-white sm:mr-3 sm:h-8 sm:w-8 sm:text-sm"
          >3</span
        >
        配置 Codex
      </h4>
      <TutorialApiKeyInput>
        <strong>方式一：一键配置（推荐）。</strong>脚本会更新 <code>{{ configPath }}</code> 中与
        <code>crs</code> 相关的配置项、把 API Key 写入 <code>{{ authPath }}</code
        >；你已有的其他配置（如 MCP、审批策略）保持不变，原文件备份为 <code>.bak</code>。
      </TutorialApiKeyInput>
      <div
        class="mb-4 rounded-lg border border-indigo-200 bg-white p-3 dark:border-indigo-700 dark:bg-gray-800 sm:mb-6 sm:p-4"
      >
        <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
          一键配置脚本
        </h6>
        <p class="mb-3 text-sm text-gray-600 dark:text-gray-400">
          模型：<code>{{ codexModel }}</code
          >，地址：<code>{{ openaiBaseUrl }}</code
          >。在 {{ shellName }} 中整段粘贴执行：
        </p>
        <div class="tutorial-command-box">
          <div
            v-for="(line, index) in oneClickLines"
            :key="`codex-${index}`"
            class="whitespace-nowrap text-gray-300"
          >
            {{ line }}
          </div>
        </div>
        <p class="mt-2 text-xs text-gray-600 dark:text-gray-400">
          💡 输出 <code>Updated ...</code> 即写入成功，运行
          <code>codex exec "用一句话介绍当前项目"</code> 验证。
        </p>
      </div>

      <p class="mb-3 text-sm font-medium text-gray-700 dark:text-gray-300 sm:mb-4 sm:text-base">
        方式二：手动配置
      </p>

      <div class="space-y-4">
        <!-- config.toml 配置 -->
        <div
          class="rounded-lg border border-yellow-200 bg-yellow-50 p-3 dark:border-yellow-500/40 dark:bg-yellow-950/30 sm:p-4"
        >
          <h6 class="mb-2 font-medium text-yellow-800 dark:text-yellow-300">
            1. 配置文件 config.toml
          </h6>
          <p class="mb-3 text-sm text-yellow-700 dark:text-yellow-300">
            在
            <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">{{ configPath }}</code>
            文件开头添加以下配置：
          </p>
          <div class="tutorial-code-box">
            <div
              v-for="(line, index) in configTomlLines"
              :key="`${line}-${index}`"
              class="whitespace-nowrap text-gray-300"
              :class="{ 'mt-2': line === '' }"
            >
              {{ line || '&nbsp;' }}
            </div>
          </div>
          <p class="mt-3 text-sm text-yellow-600 dark:text-yellow-400">一键写入命令：</p>
          <div class="tutorial-command-box mt-2">
            <div class="whitespace-nowrap text-gray-300">{{ configTomlWriteCmd }}</div>
          </div>

          <div
            class="mt-4 rounded-lg border border-cyan-200 bg-cyan-50 p-3 dark:border-cyan-500/40 dark:bg-cyan-950/30 sm:p-4"
          >
            <h6 class="mb-2 text-sm font-medium text-cyan-800 dark:text-cyan-300 sm:text-base">
              IPv4 映射 IPv6 格式（可选）
            </h6>
            <p class="mb-3 text-sm text-cyan-700 dark:text-cyan-300">
              如果直接使用 IPv6 地址访问中转服务，请只替换
              <code class="rounded bg-cyan-100 px-1 dark:bg-cyan-900">base_url</code>
              这一行；地址使用
              <code class="rounded bg-cyan-100 px-1 dark:bg-cyan-900">[::ffff:ipv4]:port</code>
              格式，路径仍然保持
              <code class="rounded bg-cyan-100 px-1 dark:bg-cyan-900">/openai</code>：
            </p>
            <div class="tutorial-code-box">
              <div class="whitespace-nowrap text-gray-300">
                base_url = "{{ ipv6OpenaiBaseUrl }}"
              </div>
            </div>
            <p class="mt-3 text-sm text-cyan-700 dark:text-cyan-300">IPv6 格式一键写入命令：</p>
            <div class="tutorial-command-box mt-2">
              <div class="whitespace-nowrap text-gray-300">{{ ipv6ConfigTomlWriteCmd }}</div>
            </div>
            <p class="mt-2 text-xs text-cyan-700 dark:text-cyan-300">
              💡 如果当前页面使用 IPv4 地址访问，会自动填入该 IPv4；否则将示例中的
              <code class="rounded bg-cyan-100 px-1 dark:bg-cyan-900">ipv4</code>
              替换为实际 IPv4 地址；如果端口显示为
              <code class="rounded bg-cyan-100 px-1 dark:bg-cyan-900">port</code>
              ，也替换为实际端口。
            </p>
          </div>
        </div>

        <!-- auth.json 配置 -->
        <div
          class="rounded-lg border border-orange-200 bg-orange-50 p-3 dark:border-orange-500/40 dark:bg-orange-950/30 sm:p-4"
        >
          <h6 class="mb-2 font-medium text-orange-800 dark:text-orange-300">
            2. 认证文件 auth.json
          </h6>
          <p class="mb-3 text-sm text-orange-700 dark:text-orange-300">
            在
            <code class="rounded bg-orange-100 px-1 dark:bg-orange-900">{{ authPath }}</code>
            文件中配置：
          </p>
          <div class="tutorial-code-box">
            <div class="whitespace-nowrap text-gray-300">{</div>
            <div class="whitespace-nowrap text-gray-300">
              &nbsp;&nbsp;"OPENAI_API_KEY": "后台创建的API密钥"
            </div>
            <div class="whitespace-nowrap text-gray-300">}</div>
          </div>
          <p class="mt-3 text-sm text-orange-600 dark:text-orange-400">一键写入命令：</p>
          <div class="tutorial-command-box mt-2">
            <div class="whitespace-nowrap text-gray-300">{{ authJsonWriteCmd }}</div>
          </div>
        </div>

        <!-- 提示 -->
        <div
          class="rounded-lg border border-yellow-200 bg-yellow-50 p-3 dark:border-yellow-500/40 dark:bg-yellow-950/30 sm:p-4"
        >
          <p class="text-sm text-yellow-700 dark:text-yellow-300">
            💡 请将示例中的
            <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">cr_xxxxxxxxxx</code>
            替换为您的实际 API 密钥
          </p>
        </div>

        <!-- 模型选择说明 -->
        <div
          class="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-500/40 dark:bg-blue-950/30 sm:p-4"
        >
          <h6 class="mb-2 font-medium text-blue-800 dark:text-blue-300">📌 模型选择</h6>
          <ul class="space-y-1 text-sm text-blue-700 dark:text-blue-300">
            <li>
              • <strong>ChatGPT Plus 订阅</strong>：仅支持通用模型，推荐
              <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">gpt-5.4</code> /
              <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">gpt-5</code> /
              <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">gpt-5.1</code>
            </li>
            <li>
              • <strong>ChatGPT Pro / Business / Enterprise 订阅</strong>：可额外使用 Codex 专属模型
              <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">gpt-5-codex</code> /
              <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">gpt-5.1-codex-max</code>
            </li>
            <li class="pt-1">
              • 若请求被上游返回
              <code class="rounded bg-blue-100 px-1 dark:bg-blue-900"
                >model is not supported when using Codex with a ChatGPT account</code
              >
              ，请将
              <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">model</code>
              改为通用模型（如
              <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">gpt-5.4</code>）
            </li>
          </ul>
        </div>
      </div>
    </div>

    <!-- 第四步：启动并使用 Codex -->
    <div id="tut-step-usage" class="mb-6 sm:mb-8">
      <h4
        class="mb-3 flex items-center text-lg font-semibold text-gray-800 dark:text-gray-300 sm:mb-4 sm:text-xl"
      >
        <span
          class="tutorial-step-marker mr-2 flex h-6 w-6 items-center justify-center rounded-full bg-orange-500 text-xs font-bold text-white sm:mr-3 sm:h-8 sm:w-8 sm:text-sm"
          >4</span
        >
        {{ hasDesktopShim ? '代理启动' : '启动并使用 Codex' }}
      </h4>
      <div
        class="rounded-xl border border-orange-100 bg-gradient-to-r from-orange-50 to-yellow-50 p-4 dark:border-orange-500/40 dark:from-orange-950/30 dark:to-yellow-950/30 sm:p-6"
      >
        <p class="mb-3 text-sm text-gray-700 dark:text-gray-300 sm:mb-4 sm:text-base">
          {{
            hasDesktopShim
              ? `配置完成后，CLI 进入项目目录即可使用；${platformName} 建议同时启用下方 Desktop 代理（Shim），恢复闪电标、模型选择器与原生生图。`
              : '配置完成后，进入项目目录即可使用 Codex：'
          }}
        </p>

        <div class="space-y-4">
          <div>
            <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
              交互式启动
            </h6>
            <div class="tutorial-command-box">
              <div class="whitespace-nowrap text-gray-300">codex</div>
            </div>
          </div>

          <div>
            <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
              在特定项目中使用
            </h6>
            <div class="tutorial-command-box">
              <div class="mb-2"># 进入你的项目目录</div>
              <div class="whitespace-nowrap text-gray-300">cd {{ projectPath }}</div>
              <div class="mb-2 mt-2"># 启动 Codex</div>
              <div class="whitespace-nowrap text-gray-300">codex</div>
            </div>
          </div>

          <div>
            <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
              带初始问题启动
            </h6>
            <div class="tutorial-command-box">
              <div class="whitespace-nowrap text-gray-300">codex "请先帮我理解这个项目结构"</div>
            </div>
          </div>

          <div>
            <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
              一次性执行并退出（适合验证配置）
            </h6>
            <div class="tutorial-command-box">
              <div class="whitespace-nowrap text-gray-300">codex exec "用一句话介绍当前项目"</div>
            </div>
          </div>

          <div>
            <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
              继续或恢复会话
            </h6>
            <div class="tutorial-command-box">
              <div class="mb-2"># 打开会话选择器</div>
              <div class="whitespace-nowrap text-gray-300">codex resume</div>
              <div class="mb-2 mt-2"># 直接继续最近一次会话</div>
              <div class="whitespace-nowrap text-gray-300">codex resume --last</div>
            </div>
          </div>

          <div>
            <h6 class="mb-2 text-sm font-medium text-gray-800 dark:text-gray-300 sm:text-base">
              检查版本和命令帮助
            </h6>
            <div class="tutorial-command-box">
              <div class="whitespace-nowrap text-gray-300">codex --version</div>
              <div class="whitespace-nowrap text-gray-300">codex --help</div>
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="platform === 'macos'"
        class="mt-4 rounded-xl border border-yellow-100 bg-gradient-to-r from-yellow-50 to-amber-50 p-4 dark:border-yellow-500/40 dark:from-yellow-950/30 dark:to-amber-950/30 sm:p-6"
      >
        <h5
          class="mb-2 flex items-center text-base font-semibold text-gray-800 dark:text-gray-200 sm:mb-3 sm:text-lg"
        >
          <i class="fas fa-wand-magic-sparkles mr-2 text-yellow-600" />
          Desktop 代理（Shim）
        </h5>
        <p class="mb-4 text-sm text-gray-700 dark:text-gray-300 sm:text-base">
          Codex Desktop（ChatGPT.app）通过中转服务使用 API Key 登录时，会隐藏闪电（Fast）开关，
          当前会话也不会暴露内置的
          <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">image_gen</code>
          图像生成工具；26.12 及以上版本还可能把模型选择器卡在"正在加载模型…"。Shim
          会同时恢复这三项：让闪电标重新出现、让模型选择器正常加载、让系统自带的 imagegen
          技能直接调用原生图像工具，无需额外安装 Skill、配置 Python SDK 或改用 CLI/API 出图。开启
          Fast 后，请求会携带
          <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">service_tier: "priority"</code
          >；原生生图会继续通过当前中转的
          <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">/openai/images/*</code>
          接口转发。Shim 依赖中转服务提供的两个只读接口（见顶部"适配版本"），用于向 Desktop
          提供账号身份与用量信息；不会改写你的提示词、模型输出或图片结果。
        </p>
        <div class="space-y-4">
          <div
            class="rounded-lg border border-yellow-200 bg-yellow-50 p-3 dark:border-yellow-500/40 dark:bg-yellow-950/30 sm:p-4"
          >
            <h6 class="mb-2 font-medium text-yellow-800 dark:text-yellow-300">1. 创建 Shim</h6>
            <p class="mb-3 text-sm text-yellow-700 dark:text-yellow-300">
              在终端中执行以下命令，创建 Shim 包装脚本和代理程序。它只代理 Desktop 的
              <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">app-server</code>
              子进程：将 apikey 登录状态映射为 ChatGPT 家族身份以恢复闪电标与模型选择器，从现有
              <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">auth.json</code>
              读取 API Key 仅注入子进程环境以启用原生
              <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">image_gen</code>，
              并把会话档位固定为 priority。普通 Codex CLI、用户提示词和图片结果不会被改写，
              本机也不会新增监听端口。
            </p>
            <div class="tutorial-command-box">
              <div class="mb-2"># 创建目录并下载 Shim 脚本</div>
              <div class="whitespace-nowrap text-gray-300">mkdir -p ~/.codex/fast-shim</div>
              <div class="mb-2 mt-2"># 创建包装脚本（codex）和代理（proxy.mjs）</div>
              <div class="whitespace-nowrap text-gray-300">
                curl -fsSL {{ fastShimCodexUrl }} -o ~/.codex/fast-shim/codex
              </div>
              <div class="whitespace-nowrap text-gray-300">
                curl -fsSL {{ fastShimProxyUrl }} -o ~/.codex/fast-shim/proxy.mjs
              </div>
              <div class="whitespace-nowrap text-gray-300">chmod +x ~/.codex/fast-shim/codex</div>
            </div>
            <p class="mt-2 text-xs text-yellow-600 dark:text-yellow-400">
              💡 两个文件由本服务直接提供，无需访问 GitHub。也可以手动下载
              <a class="underline" download="codex" :href="fastShimCodexUrl">codex</a> 和
              <a class="underline" download="proxy.mjs" :href="fastShimProxyUrl">proxy.mjs</a>
              后放到 ~/.codex/fast-shim/ 目录。
            </p>
          </div>
          <div
            class="rounded-lg border border-yellow-200 bg-yellow-50 p-3 dark:border-yellow-500/40 dark:bg-yellow-950/30 sm:p-4"
          >
            <h6 class="mb-2 font-medium text-yellow-800 dark:text-yellow-300">
              2. 启用并重启 Desktop
            </h6>
            <div class="tutorial-command-box">
              <div class="mb-2"># 让 Desktop 使用 Shim 作为内置 CLI</div>
              <div class="whitespace-nowrap text-gray-300">
                launchctl setenv CODEX_CLI_PATH ~/.codex/fast-shim/codex
              </div>
              <div class="mb-2 mt-2"># 完全退出 Codex Desktop（Cmd+Q），再重新打开</div>
              <div class="mb-2 mt-2"># 重启后输入框旁出现闪电标，新建对话即可使用原生生图</div>
            </div>
          </div>
          <div
            class="rounded-lg border border-yellow-200 bg-yellow-50 p-3 dark:border-yellow-500/40 dark:bg-yellow-950/30 sm:p-4"
          >
            <h6 class="mb-2 font-medium text-yellow-800 dark:text-yellow-300">
              3. 重启自动恢复（LaunchAgent，推荐）
            </h6>
            <p class="mb-3 text-sm text-yellow-700 dark:text-yellow-300">
              启用开关是登录会话级环境变量，<strong>重启电脑后会丢失</strong>（表现为闪电标与原生生图消失）。
              安装下面的 LaunchAgent 后每次登录自动恢复开关；带失败开放守卫：shim
              文件不存在时不会设置变量。在终端整段粘贴执行：
            </p>
            <div class="tutorial-command-box">
              <div
                v-for="(line, index) in launchAgentLines"
                :key="`la-${index}`"
                class="whitespace-nowrap text-gray-300"
              >
                {{ line }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="platform === 'macos'"
        class="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-500/40 dark:bg-blue-950/30 sm:p-4"
      >
        <h6 class="mb-2 font-medium text-blue-800 dark:text-blue-300">注意事项</h6>
        <ul class="space-y-1 text-sm text-blue-700 dark:text-blue-300">
          <li>
            • <strong>重启电脑后</strong>：已装 LaunchAgent 的会在登录时自动恢复开关，重启 Desktop
            即可；未装的需重新执行上面的启用命令，再重启 Desktop。
          </li>
          <li>
            • <strong>Desktop 更新后</strong>如果启动异常或模型选择器卡住，先重新下载上面两个 Shim
            文件（覆盖旧版）并重启 Desktop；仍异常再执行
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900"
              >launchctl unsetenv CODEX_CLI_PATH</code
            >
            关闭 Shim。
          </li>
          <li>
            • <strong>只关闭原生生图、保留 Fast：</strong>执行
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900"
              >launchctl setenv CODEX_NATIVE_IMAGE_DISABLE 1</code
            >
            后重启 Desktop；恢复时执行
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900"
              >launchctl unsetenv CODEX_NATIVE_IMAGE_DISABLE</code
            >，然后再次重启 Desktop。
          </li>
          <li>
            • <strong>关闭整个 Shim：</strong>
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900"
              >launchctl unsetenv CODEX_CLI_PATH</code
            >
            并重启 Desktop；已装 LaunchAgent 时需先
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900"
              >launchctl bootout gui/$(id -u)/local.codex.fast-shim</code
            >
            并删除 plist 文件，否则下次登录会恢复开关。
          </li>
          <li>
            • <strong>生效时机：</strong>修改 Shim、更新 API Key 或重新登录后，都需要完全退出并重启
            Desktop；生图请在重启后新建对话。
          </li>
          <li>
            • <strong>图像模型与保存位置：</strong>内置工具固定使用
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">gpt-image-2</code>
            ，不能切换其他图片模型；图片默认保存在
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">~/.codex/generated_images/</code
            >。
          </li>
          <li>
            • <strong>账号要求：</strong>中转账号池必须有可用的 ChatGPT OAuth OpenAI 账号；仅配置
            openai-responses 类型账号无法生图。
          </li>
          <li>
            • <strong>计费：</strong>Fast 按 priority 档位计费；图片生成和编辑按图片模型单独计费。
          </li>
        </ul>
      </div>

      <!-- Windows：Desktop 代理（Shim） -->
      <div
        v-if="platform === 'windows'"
        class="mt-4 rounded-xl border border-yellow-100 bg-gradient-to-r from-yellow-50 to-amber-50 p-4 dark:border-yellow-500/40 dark:from-yellow-950/30 dark:to-amber-950/30 sm:p-6"
      >
        <h5
          class="mb-2 flex items-center text-base font-semibold text-gray-800 dark:text-gray-200 sm:mb-3 sm:text-lg"
        >
          <i class="fas fa-wand-magic-sparkles mr-2 text-yellow-600" />
          Desktop 代理（Shim）
        </h5>
        <p class="mb-4 text-sm text-gray-700 dark:text-gray-300 sm:text-base">
          Codex Desktop（Windows 版，开始菜单中的 Codex）通过中转服务使用 API Key
          登录时，同样会隐藏闪电（Fast）开关、不暴露内置
          <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">image_gen</code>
          图像生成工具。Windows Shim 与 macOS 版功能一致，并共用同一个
          <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">proxy.mjs</code>。区别是
          Desktop 在 Windows 上不经过 shell 启动内置 CLI，因此包装器必须是一个
          <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">.exe</code>：下面的命令会下载
          C# 源码，用 Windows 自带的 .NET Framework 编译器在本机生成
          <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">codex.exe</code>
          启动器，不需要安装任何 SDK，也不下载二进制文件。启动器会自动定位 Desktop
          安装目录（随版本变化）中的真实
          <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">codex.exe</code>，只代理 stdio
          <code class="rounded bg-yellow-100 px-1 dark:bg-yellow-900">app-server</code>
          子进程，其余命令原样透传；找不到 node 或 proxy.mjs 时自动退回原生行为。
        </p>
        <div class="space-y-4">
          <div
            class="rounded-lg border border-yellow-200 bg-yellow-50 p-3 dark:border-yellow-500/40 dark:bg-yellow-950/30 sm:p-4"
          >
            <h6 class="mb-2 font-medium text-yellow-800 dark:text-yellow-300">1. 创建 Shim</h6>
            <p class="mb-3 text-sm text-yellow-700 dark:text-yellow-300">
              在 PowerShell 中整段粘贴执行（无需管理员权限）。如果 Desktop 已经在通过 Shim
              运行，请先完全退出 Desktop，否则旧的 codex.exe 被占用会导致编译失败。
            </p>
            <div class="tutorial-command-box">
              <div class="mb-2"># 创建目录并下载启动器源码和代理</div>
              <div class="whitespace-nowrap text-gray-300">
                New-Item -ItemType Directory -Force "$env:USERPROFILE\.codex\fast-shim" | Out-Null
              </div>
              <div class="whitespace-nowrap text-gray-300">
                curl.exe -fsSL {{ fastShimWindowsSourceUrl }} -o
                "$env:USERPROFILE\.codex\fast-shim\CodexFastShim.cs"
              </div>
              <div class="whitespace-nowrap text-gray-300">
                curl.exe -fsSL {{ fastShimProxyUrl }} -o
                "$env:USERPROFILE\.codex\fast-shim\proxy.mjs"
              </div>
              <div class="mb-2 mt-2"># 用系统自带的编译器生成启动器 codex.exe</div>
              <div class="whitespace-nowrap text-gray-300">{{ windowsShimCompileCmd }}</div>
              <div class="mb-2 mt-2"># 自检：应输出 codex-cli 版本号</div>
              <div class="whitespace-nowrap text-gray-300">
                &amp; "$env:USERPROFILE\.codex\fast-shim\codex.exe" --version
              </div>
            </div>
            <p class="mt-2 text-xs text-yellow-600 dark:text-yellow-400">
              💡 两个文件由本服务直接提供，也可以手动下载
              <a class="underline" download="CodexFastShim.cs" :href="fastShimWindowsSourceUrl"
                >CodexFastShim.cs</a
              >
              和
              <a class="underline" download="proxy.mjs" :href="fastShimProxyUrl">proxy.mjs</a>
              后放到 %USERPROFILE%\.codex\fast-shim\ 目录再执行编译命令。
            </p>
          </div>
          <div
            class="rounded-lg border border-yellow-200 bg-yellow-50 p-3 dark:border-yellow-500/40 dark:bg-yellow-950/30 sm:p-4"
          >
            <h6 class="mb-2 font-medium text-yellow-800 dark:text-yellow-300">
              2. 启用并重启 Desktop
            </h6>
            <p class="mb-3 text-sm text-yellow-700 dark:text-yellow-300">
              开关是<strong>用户级环境变量</strong>，写入后永久生效，重启电脑也不会丢失，因此
              Windows 不需要 macOS 的 LaunchAgent。
            </p>
            <div class="tutorial-command-box">
              <div class="mb-2"># 让 Desktop 使用 Shim 作为内置 CLI</div>
              <div class="whitespace-nowrap text-gray-300">{{ windowsShimEnableCmd }}</div>
              <div class="mb-2 mt-2">
                # 完全退出 Codex Desktop（任务栏托盘图标右键 → 退出），再从开始菜单重新打开
              </div>
              <div class="mb-2 mt-2"># 重启后输入框旁出现闪电标，新建对话即可使用原生生图</div>
            </div>
          </div>
          <div
            class="rounded-lg border border-yellow-200 bg-yellow-50 p-3 dark:border-yellow-500/40 dark:bg-yellow-950/30 sm:p-4"
          >
            <h6 class="mb-2 font-medium text-yellow-800 dark:text-yellow-300">3. 确认已生效</h6>
            <div class="tutorial-command-box">
              <div class="mb-2"># 应输出 ...\.codex\fast-shim\codex.exe</div>
              <div class="whitespace-nowrap text-gray-300">
                [Environment]::GetEnvironmentVariable('CODEX_CLI_PATH', 'User')
              </div>
              <div class="mb-2 mt-2">
                # 重启 Desktop 后应看到 launcher ... proxy 与 restored account status ...
                kind=chatgpt
              </div>
              <div class="whitespace-nowrap text-gray-300">
                Get-Content "$env:USERPROFILE\.codex\fast-shim\shim.log" -Tail 20
              </div>
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="platform === 'windows'"
        class="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-500/40 dark:bg-blue-950/30 sm:p-4"
      >
        <h6 class="mb-2 font-medium text-blue-800 dark:text-blue-300">注意事项</h6>
        <ul class="space-y-1 text-sm text-blue-700 dark:text-blue-300">
          <li>
            • <strong>Desktop 更新后</strong>：启动器会自动找到新版本的内置
            codex.exe，一般无需处理；若启动异常或模型选择器卡住，先完全退出 Desktop，重新执行上面的
            「1. 创建 Shim」（覆盖旧文件并重新编译）再打开；仍异常则关闭 Shim。
          </li>
          <li>
            • <strong>只关闭原生生图、保留 Fast：</strong>执行
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900"
              >[Environment]::SetEnvironmentVariable('CODEX_NATIVE_IMAGE_DISABLE', '1',
              'User')</code
            >
            后重启 Desktop；恢复时把值改为
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">$null</code> 再重启 Desktop。
          </li>
          <li>
            • <strong>关闭整个 Shim：</strong>
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">{{
              windowsShimDisableCmd
            }}</code>
            并重启 Desktop；之后可删除
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900"
              >%USERPROFILE%\.codex\fast-shim</code
            >
            目录。
          </li>
          <li>
            • <strong>沙箱：</strong>启用 Shim 后 Desktop 会把它视为自定义 CLI，不再使用安装包内置的
            Windows 沙箱服务，改为按
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">config.toml</code> 中
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">[windows] sandbox</code>
            的设置运行（与独立 Codex CLI 相同），建议设为
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">"elevated"</code>。
          </li>
          <li>
            • <strong>生效时机：</strong>修改 Shim、更新 API Key 或重新登录后，都需要完全退出并重启
            Desktop；生图请在重启后新建对话。
          </li>
          <li>
            • <strong>图像模型与保存位置：</strong>内置工具固定使用
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900">gpt-image-2</code>
            ；图片默认保存在
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900"
              >%USERPROFILE%\.codex\generated_images\</code
            >。
          </li>
          <li>
            • <strong>账号要求与计费：</strong>与 macOS 相同，中转账号池需有可用的 ChatGPT OAuth
            OpenAI 账号；Fast 按 priority 档位计费，图片按图片模型单独计费。
          </li>
          <li>
            • <strong>排查日志：</strong>
            <code class="rounded bg-blue-100 px-1 dark:bg-blue-900"
              >%USERPROFILE%\.codex\fast-shim\shim.log</code
            >（不记录参数值与 API Key）。
          </li>
        </ul>
      </div>
    </div>

    <!-- 故障排除 -->
    <div id="tut-step-faq" class="mb-8">
      <h4
        class="mb-3 flex items-center text-lg font-semibold text-gray-800 dark:text-gray-300 sm:mb-4 sm:text-xl"
      >
        <i class="fas fa-wrench mr-2 text-red-600 sm:mr-3" />
        {{ platformName }} 常见问题解决
      </h4>
      <div class="apple-accordion-group">
        <details class="apple-accordion">
          <summary class="apple-accordion__summary">安装后提示 codex 命令不可用</summary>
          <div class="apple-accordion__content">
            <p class="mb-2">这通常是 npm 全局安装目录没有加入 PATH：</p>
            <ul class="list-inside list-disc space-y-1 text-sm">
              <template v-if="platform === 'windows'">
                <li>
                  重新打开 PowerShell 后再执行
                  <code>codex --version</code>
                </li>
                <li>
                  确认 npm 全局目录（通常是
                  <code>%APPDATA%\npm</code>）已经加入 PATH
                </li>
              </template>
              <template v-else>
                <li>
                  重新打开终端后再执行
                  <code>codex --version</code>
                </li>
                <li>如果使用 nvm，请确认当前 shell 已加载 nvm 的环境变量</li>
              </template>
            </ul>
          </div>
        </details>

        <details class="apple-accordion">
          <summary class="apple-accordion__summary">中国大陆镜像安装失败或版本落后</summary>
          <div class="apple-accordion__content">
            <p class="mb-2">npm 镜像可能需要时间同步最新包，可以尝试：</p>
            <ul class="list-inside list-disc space-y-1 text-sm">
              <li>等待镜像同步后重新执行安装命令</li>
              <li>
                恢复官方源：
                <code class="rounded bg-gray-200 px-1 text-xs dark:bg-gray-700 sm:text-sm"
                  >npm config set registry https://registry.npmjs.org/</code
                >
              </li>
              <li>确认没有把镜像源永久保留在 CI 或生产环境中</li>
            </ul>
          </div>
        </details>

        <details class="apple-accordion">
          <summary class="apple-accordion__summary">Codex 提示没有可用的内置图像生成工具</summary>
          <div class="apple-accordion__content">
            <ul class="list-inside list-disc space-y-1 text-sm">
              <li>确认已完成第 4 步的 Shim 安装和 Desktop 重启（macOS / Windows）</li>
              <li>
                执行 <code>{{ shimGetEnvCmd }}</code
                >，应输出
                <code>{{ shimPathDisplay }}</code>
                对应路径；为空说明开关未生效，重新执行启用命令并重启 Desktop
              </li>
              <li>请在重启后新建对话，旧会话不会自动刷新工具列表</li>
              <li>确认当前模型支持图片输入，并且中转账号池有可用的 ChatGPT OAuth OpenAI 账号</li>
            </ul>
          </div>
        </details>

        <details class="apple-accordion">
          <summary class="apple-accordion__summary">Desktop 模型选择器卡在"正在加载模型…"</summary>
          <div class="apple-accordion__content">
            <ul class="list-inside list-disc space-y-1 text-sm">
              <li>
                确认 Shim 为 2026-12-15 或之后版本：重新执行第 4 步的「1. 创建
                Shim」覆盖旧文件，再完全退出并重启 Desktop
              </li>
              <li>
                确认中转服务包含"适配版本"中列出的两个只读接口；旧版中转服务请关闭 Shim（<code>{{
                  shimDisableCmd
                }}</code>
                后重启 Desktop）
              </li>
              <li>
                若自行配置过
                <code>model_catalog_json</code>
                自定义模型目录，目录中必须包含当前选中的模型；缺条目时Desktop 会解析不到模型，可从
                bundled CLI 或官方目录补齐对应条目
              </li>
              <li>
                仍异常时执行 <code>{{ shimDisableCmd }}</code> 并重启 Desktop 恢复原生行为
              </li>
            </ul>
          </div>
        </details>

        <details class="apple-accordion">
          <summary class="apple-accordion__summary">Codex 没有走中转服务</summary>
          <div class="apple-accordion__content">
            <p class="mb-2">请检查以下配置项：</p>
            <ul class="list-inside list-disc space-y-1 text-sm">
              <li>
                <code class="rounded bg-gray-200 px-1 text-xs dark:bg-gray-700 sm:text-sm"
                  >model_provider = "crs"</code
                >
                是否位于
                <code>{{ configPath }}</code>
                文件开头
              </li>
              <li>
                <code class="rounded bg-gray-200 px-1 text-xs dark:bg-gray-700 sm:text-sm"
                  >base_url</code
                >
                是否指向当前服务的
                <code>/openai</code>
                路径
              </li>
              <li>Nginx 反向代理需要保留下划线请求头，否则粘性会话可能失效</li>
            </ul>
          </div>
        </details>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useTutorialUrls } from '@/utils/useTutorialUrls'
import { filterModels, tutorialApiKey, useRelayModels } from '@/utils/useTutorialShared'
import { buildCodexScript } from '@/utils/tutorialConfigScripts'
import NodeInstallTutorial from './NodeInstallTutorial.vue'
import TutorialApiKeyInput from './TutorialApiKeyInput.vue'

const props = defineProps({
  platform: {
    type: String,
    required: true,
    validator: (value) => ['windows', 'macos', 'linux'].includes(value)
  }
})

// 实测通过的客户端版本；更新 Shim 或配置模板后需重新实测并更新此处
const verifiedVersions = {
  cli: '0.171.0',
  desktop: '26.1209.41427',
  desktopBuild: '2026-12-09 构建，内置 app-server 0.171.0 / 后台服务 0.174.0',
  date: '2026-12-15',
  desktopWindows: '26.1212.5555.0',
  desktopWindowsBuild: 'Microsoft Store 版，内置 app-server 0.178.0-alpha.5',
  windowsDate: '2026-12-17'
}

const { openaiBaseUrl, ipv6OpenaiBaseUrl } = useTutorialUrls()

// Fast shim 文件随前端构建产出（public/fast-shim -> dist/fast-shim），
// 由本服务直接提供下载，不依赖 GitHub（国内无法访问 raw.githubusercontent.com）
const fastShimBase = `${window.location.origin}${import.meta.env.BASE_URL}fast-shim`
const fastShimCodexUrl = `${fastShimBase}/codex`
const fastShimProxyUrl = `${fastShimBase}/proxy.mjs`
// Windows：Desktop 不经 shell 启动 CODEX_CLI_PATH，包装器须为 .exe；下发 C# 源码在本机用
// 系统自带 csc.exe 编译，避免分发二进制
const fastShimWindowsSourceUrl = `${fastShimBase}/CodexFastShim.cs`
const windowsShimDir = '$env:USERPROFILE\\.codex\\fast-shim'
const windowsShimCompileCmd = `& "$env:WINDIR\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe" /nologo /optimize+ /target:exe "/out:${windowsShimDir}\\codex.exe" "${windowsShimDir}\\CodexFastShim.cs"`
const windowsShimEnableCmd = `[Environment]::SetEnvironmentVariable('CODEX_CLI_PATH', "${windowsShimDir}\\codex.exe", 'User')`
const windowsShimDisableCmd = `[Environment]::SetEnvironmentVariable('CODEX_CLI_PATH', $null, 'User')`

// 重启保活：登录时恢复 CODEX_CLI_PATH；守卫保证 shim 缺失时不设置变量
const launchAgentLines = [
  'mkdir -p ~/Library/LaunchAgents',
  'cat > ~/Library/LaunchAgents/local.codex.fast-shim.plist <<EOF',
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0"><dict>',
  '  <key>Label</key><string>local.codex.fast-shim</string>',
  '  <key>RunAtLoad</key><true/>',
  '  <key>ProgramArguments</key><array>',
  '    <string>/bin/bash</string><string>-c</string>',
  '    <string>[ -x "$HOME/.codex/fast-shim/codex" ] &amp;&amp; /bin/launchctl setenv CODEX_CLI_PATH "$HOME/.codex/fast-shim/codex" || true</string>',
  '  </array>',
  '</dict></plist>',
  'EOF',
  'launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.codex.fast-shim.plist',
  'launchctl getenv CODEX_CLI_PATH'
]

const relayModels = useRelayModels()
const codexModel = computed(
  () => filterModels(relayModels.openai, /^gpt-/, [{ value: 'gpt-5.4' }])[0].value
)

const shellName = computed(() => (props.platform === 'windows' ? 'PowerShell' : '终端'))

// Desktop 代理（Shim）目前提供 macOS 与 Windows 两个版本
const hasDesktopShim = computed(() => ['macos', 'windows'].includes(props.platform))
const isWindows = computed(() => props.platform === 'windows')
const shimGetEnvCmd = computed(() =>
  isWindows.value
    ? "[Environment]::GetEnvironmentVariable('CODEX_CLI_PATH', 'User')"
    : 'launchctl getenv CODEX_CLI_PATH'
)
const shimDisableCmd = computed(() =>
  isWindows.value ? windowsShimDisableCmd : 'launchctl unsetenv CODEX_CLI_PATH'
)
const shimPathDisplay = computed(() =>
  isWindows.value ? '%USERPROFILE%\\.codex\\fast-shim\\codex.exe' : '~/.codex/fast-shim/codex'
)

const oneClickLines = computed(() =>
  buildCodexScript(props.platform, {
    baseUrl: openaiBaseUrl.value,
    apiKey: tutorialApiKey.value,
    model: codexModel.value
  })
)

const platformName = computed(() => {
  const names = { windows: 'Windows', macos: 'macOS', linux: 'Linux / WSL2' }
  return names[props.platform]
})

const projectPath = computed(() =>
  props.platform === 'windows' ? 'C:\\path\\to\\your\\project' : '/path/to/your/project'
)

const configPath = computed(() =>
  props.platform === 'windows' ? '%USERPROFILE%\\.codex\\config.toml' : '~/.codex/config.toml'
)

const authPath = computed(() =>
  props.platform === 'windows' ? '%USERPROFILE%\\.codex\\auth.json' : '~/.codex/auth.json'
)

const configTomlLines = computed(() => [
  'model_provider = "crs"',
  `model = "${codexModel.value}"`,
  'disable_response_storage = true',
  'preferred_auth_method = "apikey"',
  '',
  '[model_providers.crs]',
  'name = "crs"',
  `base_url = "${openaiBaseUrl.value}"`,
  'wire_api = "responses"',
  'requires_openai_auth = true',
  'supports_websockets = true'
])

const configTomlContent = computed(() => configTomlLines.value.join('\n'))

const ipv6ConfigTomlLines = computed(() =>
  configTomlLines.value.map((line) =>
    line.startsWith('base_url = ') ? `base_url = "${ipv6OpenaiBaseUrl.value}"` : line
  )
)

const ipv6ConfigTomlContent = computed(() => ipv6ConfigTomlLines.value.join('\n'))

const buildConfigWriteCmd = (content) => {
  if (props.platform === 'windows') {
    const escaped = content.replace(/"/g, '`"').replace(/\n/g, '`n')
    return `New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\\.codex" | Out-Null; "${escaped}" | Set-Content -Path "$env:USERPROFILE\\.codex\\config.toml" -Force`
  }

  const escaped = content.replace(/\n/g, '\\n')
  return `mkdir -p ~/.codex && printf '${escaped}\\n' > ~/.codex/config.toml`
}

const configTomlWriteCmd = computed(() => buildConfigWriteCmd(configTomlContent.value))
const ipv6ConfigTomlWriteCmd = computed(() => buildConfigWriteCmd(ipv6ConfigTomlContent.value))

const authJsonWriteCmd = computed(() => {
  if (props.platform === 'windows') {
    return `New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\\.codex" | Out-Null; '{"OPENAI_API_KEY": null}' | Set-Content -Path "$env:USERPROFILE\\.codex\\auth.json" -Force`
  }
  return `mkdir -p ~/.codex && echo '{"OPENAI_API_KEY": null}' > ~/.codex/auth.json`
})
</script>

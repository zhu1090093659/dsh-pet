# dsh-pet 删减候选审计

审计范围：`/home/zcl/code/dsh-web/satellites/dsh-pet`（独立 git 仓库，`main` 分支；不涉及外层 dsh-web 仓库），仅统计 `git ls-files` 已跟踪文件。基线快照：HEAD `c6e6f203b4aeda7052acfdef6fe28fe9c58724a2`（`test(pet): turn historical fixes into property tests and matrix`）。审计开始时 HEAD 为 `80f2eff73fb6728b51447e81dc9cbc8cfa8fcf97`，期间其他会话先后合入 51caef9（+393 行）与 c6e6f20（+1,289 行：tests +1,211、benchmarks +78），本文所有数字与锚点均按 c6e6f20 复核；并行改动工作树时，行号以符号名和 HEAD 快照为准（复核命令见文末）。

工作树另有并行改动，均不计入基线：未跟踪 `benchmarks/pet/README.md`（89 行）、`tests/static-cache.spec.ts` 的 1 行未提交修改；本审计产物 `benchmarks/pet/prune-candidates.md` 本身也不计入基线。

行数口径：按 `git show HEAD:<path>` 的换行字节数统计（与 `wc -l` 同口径，含 webp/gif/png 二进制换行字节）。
- 全量口径：3,846 个 tracked 文件，**1,321,882 行**。
- 二进制资产：`assets/` 下 3,613 个 webp/gif/png 计 **1,277,775 行** + `docs/pr-evidence/` 3 个 PNG 计 **2,594 行** = **1,280,369 行（96.86%）**。
- 文本口径（剔除全部二进制资产）：**41,513 行（3.14%）**。
- 仅代码口径（src + tests + scripts + shared + contracts）：**31,193 行（2.36%）**。

## 结论

- 全量 1,321,882 行里 96.86% 是图片二进制换行字节；文本只有 41,513 行，其中 src 23,487（生产 14,783 + 测试内联 8,704）、tests 5,998、scripts 561、shared 251、contracts 896。
- 50% 目标：全量剩余 ≤660,941 行（需删 ≥660,941）、文本 ≤20,756 行（需删 ≥20,757）、代码 ≤15,596 行（需删 ≥15,597）。
- 可安全删减（4 处未引用导出 35 行 + 1 处未引用本地函数 4 行 + 2 个未引用 locale 键 4 行 + 重复 helper 合并 16 行 + 测试 setup helper 合并 265 行）合计 **324 行**：占全量 0.025%、文本 0.78%、代码 1.04%。
- 把需产品/文档/维护决定与高风险项全部算上，上限约 **4,011 行**（文本 9.66%、代码 12.86%）：其中 `docs/pr-evidence/` 2,703 行、legacy 兼容 465 行、`benchmarks/pet/baseline.json` 386 行、CSS 同文件重复声明合并 46 行。
- **50% 在三种口径下均不可达**（在不删产品行为、不降测试/文档保障的约束下）：
  - 全量口径：即使删光全部文本与 PNG（44,107 行）仍差 **616,834 行**，只能删内置宠物二进制资产；例如 jyn 467,619 + doro 237,296 = 704,915 行，等于直接删掉两只内置宠物。
  - 文本口径：保守 324 行仅 0.78%；删光全部测试 14,999 行仍差 5,758 行；再把全部 docs（3,931）、.agents（374）、benchmarks（983）删光仍差 470 行，只能继续删根目录 lockfile/README/许可/配置。
  - 代码口径：删光全部测试 14,999 行后剩 16,194 行，仍超一半 598 行，必须再删 4.0% 的生产 src。
- 明确没有可删项的范围：未引用 CSS 类 **0**（3 个 CSS Module 共 120 个类全部有引用；src/tests 无 `css[...]` 动态取值）；skip/todo/only 测试 **0**；未引用本地顶层声明仅 `assetUrl` 1 处；4 处未使用 import 说明符都在多说明符 import 行内，**0 行**可减；`pet.gameplay.buy` 被 `tr('pet.gameplay.' + name)` 动态回退覆盖，不判死。

## 面积统计

| 类别 | 文件数 | 行数 | 占全量 |
| --- | ---: | ---: | ---: |
| assets 二进制（webp/gif/png） | 3,613 | 1,277,775 | 96.66% |
| docs/pr-evidence PNG | 3 | 2,594 | 0.20% |
| src（生产 64 文件 14,783 行 + 测试 36 文件 8,704 行） | 100 | 23,487 | 1.78% |
| tests（仓库级 spec 与 tests/support/pbt.ts） | 27 | 5,998 | 0.45% |
| root（pnpm-lock 2,854、README 三件套 778、LICENSE/THIRD_PARTY 390、package.json 126、其余配置 383） | 22 | 4,531 | 0.34% |
| assets 文本（pet.json、voice.json、decoration.json、README/LICENSE） | 17 | 2,674 | 0.20% |
| docs/pr-evidence 文本（NOTES.md、txt） | 4 | 109 | 0.01% |
| docs/release-notes | 31 | 1,228 | 0.09% |
| benchmarks/pet（baseline.json 386、scenarios.mjs 373、run.mjs 119、bug-fix-matrix.md 78、ts-loader.mjs 27） | 5 | 983 | 0.07% |
| contracts（3 个 JSON schema） | 3 | 896 | 0.07% |
| scripts（2 个脚本 264 + 2 个测试 297） | 4 | 561 | 0.04% |
| .github | 5 | 409 | 0.03% |
| .agents（notes 312 + skill 62） | 8 | 374 | 0.03% |
| shared（tsdown.client.ts 239 + web-platform.ts 12） | 2 | 251 | 0.02% |
| locale（en.json 6 + zh.json 6） | 2 | 12 | 0.00% |
| **合计** | **3,846** | **1,321,882** | **100.00%** |

二进制资产细分（按用途）：`assets/` 的 `thumb/` 3,146 文件 925,198 行、`previews/` 134 文件 237,123 行、`spritesheet.webp` 7 文件 57,061 行、jyn-foxtail 的 `frames/` 325 文件 58,391 行、decorations 1 文件 2 行。全量口径的绝大比例来自 frames2d 逐帧动画 webp（`thumb/` 实际就是动画帧目录，不是选择器缩略图）。

## 分类统计

| 分类 | 保守可缩减 | 可选上限 | 说明 |
| --- | ---: | ---: | --- |
| dead-code（src） | 39 | 44 | 4 处未引用导出 35 行（AFFINITY_RANKS_EN 11、secretField 3、readBoundedJson 17、asJsonObject 4）+ `src/registry.ts:61` 未引用本地函数 `assetUrl` 4 行；上限含删除后的空行 |
| dead-code（locale） | 4 | 6 | 2 个确定未引用键 `pet.state.loading`、`pet.state.error`（zh/en 各 2 行）；上限含条件项 `pet.gameplay.buy`（2 行） |
| dead-code（imports） | 0 | 0 | 4 处未使用 import 说明符都在多说明符 import 行内，删标识符不减行 |
| dead-code（CSS） | 0 | 0 | 3 个 CSS Module 共 120 个类全部有引用，未发现死类 |
| duplication（src helper） | 16 | 16 | isRecord/unknownKeys 抽取净省 12 行 + boundedString 抽取净省 4 行；正则/扩展名常量合并净省 0 行（import 抵消） |
| stale-tests（setup/helper 合并，不删断言） | 265 | 345 | 只合并测试脚手架与重复 helper，断言、标题、用例数不变 |
| styles（CSS 同文件重复声明，高风险） | 0 | 46 | `pet.module.css` 7 组约 31 行 + `settings-card.module.css` 5 组约 15 行 |
| legacy（需产品决定） | 0 | 465 | v1 manifest 兼容 400（原始 421）+ legacy activity/status 事件 50 + 旧扁平 name 15 |
| docs/pr-evidence（需文档决定） | 0 | 2,703 | 3 PNG 2,594 + 4 文本 109；NOTES 自述可删，但 release notes 与 notes 引用目录路径 |
| benchmarks/pet/baseline.json（需维护决定） | 0 | 386 | `run.mjs` 不读它，仅人工对照基线；22 个结果 id 与 22 个场景全匹配 |
| **合计** | **324** | **4,011** | 保守口径不含高风险与需决定项 |

口径：duplication 为抽出共享源后的净减少（已扣除新共享文件本身与新增 import 行数）；stale-tests 只合并 setup/helper，不改断言、不改标题、不删用例；dead-code 的估算为删除的行数（不计空行时为保守值，上限含空行）。

## 候选表（按优先级）

验证列使用文末“验证命令图例”编号。估算行数为保守净省行数；上限见分类统计表。

| # | 候选与锚点 | 分类 | 处置 | 估算行数 | 风险 | 验证 |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | `src/affinity.ts:44-54` 删除 `AFFINITY_RANKS_EN`（全仓仅定义处 1 次命中，无任何引用） | dead-code | 可安全删除 | 11 | 低 | V-type,V-test |
| 2 | `src/client/settings-form.ts:96-98` 删除 `secretField`（全仓零引用，仅导出未使用） | dead-code | 可安全删除 | 3 | 低 | V-type,V-test |
| 3 | `src/http.ts:30-46` 删除 `readBoundedJson`、`:88-91` 删除 `asJsonObject`（全仓零引用；文件头标注为 `shared/host/http.ts` 的生成副本，但 dsh-web 的 sync-shared 不写卫星仓，需注意与上游保持同步） | dead-code | 可安全删除（低风险） | 21 | 低 | V-type,V-test |
| 4 | `src/registry.ts:61-64` 删除未引用本地函数 `assetUrl`（51caef9 perf 重构后调用点全部改为 `urlPrefix` 拼接，全仓仅定义处 1 次命中） | dead-code | 可安全删除 | 4 | 低 | V-type,V-test,V-bench |
| 5 | `src/client/locales.ts:23-24,103-104` 删除未引用键 `pet.state.loading`、`pet.state.error`（唯一命中在字典自身；`src/client/index.ts:319` 的 `pet.state transport error` 是普通错误文本，不是键） | dead-code | 可安全删除 | 4 | 低 | V-test,V-type |
| 6 | 4 处未使用 import 说明符：`scripts/dsh-pet-migrate-v2.test.mjs:4` 的 `mkdirSync`、`scripts/dsh-pet.test.mjs:4` 的 `readFileSync`、`src/client/index.ts:4` 的 `SessionId`、`src/index.test.ts:2` 的 `PET_FORM_DEFAULTS` | dead-code（卫生） | 可安全删除 | 0 | 低 | V-type,V-scripts |
| 7 | `src/manifest-v2.ts:130-132,134-136`、`src/gameplay.ts:131-133,135-137`、`src/decoration.ts:36-38,40-42` 的 `isRecord`/`unknownKeys`，加 `src/voice-pack.ts:57-59`、`src/client/renderers/frames2d.ts:42-44` 的 `isRecord`，抽到 `src/object-guard.ts`（删除 24 行，新增 7 行模块 + 5 行 import，净省 12） | duplication | 可安全执行 | 12 | 低 | V-type,V-test |
| 8 | `src/announce.ts:25-30` 与 `src/panel-actions.ts:36-41` 的 `boundedString` 抽到公共模块（删除 12 行，新增约 6 行模块 + 2 行 import，净省约 4） | duplication | 可安全执行 | 4 | 低 | V-type,V-test |
| 9 | 正则/扩展名常量重复：`PET_ID_PATTERN`（`src/decoration.ts:24`、`src/manifest-v2.ts:90`、`src/registry.ts:204`）与 `KEBAB`（`src/gameplay.ts:101`）、`FRAMES2D_TRACK_NAME`（`src/manifest-v2.ts:289`）；`PATH_SEGMENT_PATTERN`（`src/decoration.ts:25`、`src/manifest-v2.ts:91`、`src/registry.ts:205`）与 `PREVIEW_PATTERN`（`src/routes.ts:21`）；`FRAMES2D_IMAGE_EXTENSIONS`（`src/manifest-v2.ts:294`、`src/registry.ts:448`）。合并净省 0 行（删 10 行，加约 5 行模块 + 6 行 import） | duplication | 可执行（仅卫生） | 0 | 低 | V-type |
| 10 | `tests/service-enabled.spec.ts` 45 个用例全部重复脚手架（45 处 `const ctx = new Context()`、45 处 `const dir = tempDir()`、45 处 `try`/`const service = new PetService(...)`/`} finally`/`rmSync(...)` 共 270 行，另 35 行 `makeSession(...)`；如 `:216-235`、`:240-261`、`:266-303`）抽 `withService`，净省约 200 行（上限约 240） | stale-tests | 可安全执行（只合并 setup） | 200 | 低 | V-test |
| 11 | 路由测试 HTTP server 与路由分发样板：`tests/routes.spec.ts:55-75`、`tests/gameplay.spec.ts:100-120`、`tests/panel-actions.spec.ts:34-47`、`tests/asset-security.spec.ts:46-63`、`tests/live2d-assets.spec.ts:25-41`（另 `tests/static-cache.spec.ts:24-30` 的 `serve`）抽到 `tests/support/pet-server.ts` | stale-tests | 可安全执行 | 30 | 低 | V-test |
| 12 | `fixtureRegistry` 三份重复：`tests/service-enabled.spec.ts:18-38`、`tests/pet-host-settings.spec.ts:23-43`、`tests/pet-visibility-authority.spec.ts:10-25`（合计 59 行）抽公共 helper，净省约 20 行 | stale-tests | 可安全执行 | 20 | 低 | V-test |
| 13 | 测试小 helper 重复：`tempDir`（`src/persist.test.ts:23`、`src/registry.test.ts:20`、`src/service.test.ts:9`、`tests/service-enabled.spec.ts:210`）、`url`（`tests/asset-security.spec.ts:70`、`tests/live2d-assets.spec.ts:84`、`tests/routes.spec.ts:82`）、`mulberry32`（`tests/affinity-pbt.spec.ts:11-20`、`tests/gameplay-pbt.spec.ts:6-15`，可改用已入库的 `tests/support/pbt.ts` 的 `createPrng`）、`WEBP_BYTES`（5 个 spec）、`post`（`tests/gameplay.spec.ts:77`、`tests/panel-actions.spec.ts:55`） | stale-tests | 可安全执行 | 15 | 低 | V-test |
| 14 | v1 manifest 兼容层：`src/manifest-v2.ts:504-539` `compatV1` + `:621-626` 分支；`src/registry.ts:317,349-369,667-674` `flattenV2Sprite2d` 与 v1 分支；`scripts/dsh-pet-migrate-v2.mjs`（116）+ 测试（124）；`scripts/dsh-pet.cjs:106-108`；相关测试 `src/manifest-v2.test.ts:62-111`、`src/registry.test.ts:497-545`、`scripts/dsh-pet.test.mjs:73-79`。原始合计约 421 行，保守按 400 计 | legacy | 需产品决定（停止支持 v1 pet.json / 删除迁移工具） | 400 | 高 | V-all,V-cli |
| 15 | legacy `activity/status` 事件输入与 `rewardLegacyTurn`：`src/service.ts:369-381,689-691`、`src/ledger.ts:43,162-168`、`tests/service-enabled.spec.ts:43-47,199-207,871-890`（约 50 行） | legacy | 需产品决定（不再兼容旧宿主事件） | 50 | 中高 | V-test |
| 16 | 旧扁平 `name` 迁移：`src/persist.ts:81-82,186-188`、`tests/service-enabled.spec.ts:1064-1074`（约 15 行） | legacy | 需产品决定（放弃旧 pet.json 名字迁移） | 15 | 中 | V-test |
| 17 | `docs/pr-evidence/` 全部 7 文件（3 PNG 2,594 行 + NOTES.md/txt 109 行）。`NOTES.md` 自述“review material, not read by the plugin, outside npm files… Drop the directory before merge if you would rather not carry it”；但 `docs/release-notes/v0.4.7.md:23`、`v0.4.8.md:21` 与 `.agents/notes/implemented/process/2026-11-05-pet-intake-round.md:19` 引用目录路径 | docs/evidence | 需文档/产品决定 | 2,703 | 中（仅证据与链接，不影响构建） | 文档复核 |
| 18 | `benchmarks/pet/baseline.json` 386 行。22 个结果 id 与 `benchmarks/pet/scenarios.mjs` 的 22 个场景完全一致，无陈旧条目；`run.mjs` 不读取它，仅作提交在库的人工对照基线（`--out` 才写文件） | benchmarks | 需维护决定 | 386 | 低中 | V-bench |
| 19 | CSS 同文件重复声明体合并：`src/client/pet.module.css` 7 组（约 31 行）、`src/client/settings-card.module.css` 5 组（约 15 行），`src/client/settings-section.module.css` 0 组 | styles | 可选（高风险） | 0 | 高（层叠顺序与规则合并变化） | V-ui,V-test |
| 20 | vendored 兼容副本：`src/pair-access.ts`（legacy `remoteWebUiPairing` 回退）、`src/loopback.ts`、`src/client/web-extension-page.ts`（integrated/legacy seat 双挂载） | legacy（vendored） | 不建议（需上游 shared 与产品共同决定） | 0 | 高（安全边界/旧宿主挂载） | V-test,V-ui |

## 证据与复核

### dead-code

- **未引用导出 4 处（35 行）**：对 tracked TS/TSX/MJS/CJS 全部 424 个 `export function/const/class/type/interface/enum` 声明，在全仓 tracked 文本（含 tests、scripts、contracts、docs、assets JSON）按标识符边界检索，只有定义自身出现、且本文件其他位置也不使用的共 4 处：`src/affinity.ts:44` `AFFINITY_RANKS_EN`（44-54，11 行）、`src/client/settings-form.ts:96` `secretField`（96-98，3 行）、`src/http.ts:36` `readBoundedJson`（JSDoc+函数 30-46，17 行）、`src/http.ts:89` `asJsonObject`（注释+函数 88-91，4 行）。其余 420 个导出至少有一处引用（其中约 90 处仅本文件引用；删 `export` 关键字不减行，不计入）。复核：`git grep -n -w 'AFFINITY_RANKS_EN\|secretField\|readBoundedJson\|asJsonObject' HEAD -- .`。
- **未引用本地函数 1 处（4 行）**：`src/registry.ts:61-64` `assetUrl`。51caef9 的 perf 重构把 `resolvePetManifest`、`resolveLive2dEntry`、`resolveFrames2dEntry` 等处的 `assetUrl(...)` 调用改成 `urlPrefix` 字符串拼接，导致该函数全仓只剩定义 1 次命中（`80f2eff` 时它还出现 7 次）。复核：`git grep -n -w 'assetUrl' HEAD -- .`。
- **未使用 import 4 处（0 行）**：`scripts/dsh-pet-migrate-v2.test.mjs:4` 的 `mkdirSync`、`scripts/dsh-pet.test.mjs:4` 的 `readFileSync`、`src/client/index.ts:4` 的 `SessionId`、`src/index.test.ts:2` 的 `PET_FORM_DEFAULTS`。它们都在一行多说明符的 import 语句内，删除后不减少行数；复核时按 `git grep -n -w` 检查标识符出现次数。
- **未引用 CSS 类为 0**：三个 CSS Module 分别是 `src/client/pet.module.css` 53 类、`src/client/settings-card.module.css` 48 类、`src/client/settings-section.module.css` 19 类，共 120 类；逐个类名在全部 tracked TS/TSX（含 tests）中检索，120 个类全部有引用，且没有任何类只出现在测试里。全仓 `git grep -n 'css\[' -- src tests` 为 0 命中（不存在 `css[...]` 动态取值），引用形式都是 `css.xxx`；因此不存在被动态隐藏的未使用类。`settings-card.module.css`（741 行）是来自 dsh-web shared 的 vendored 副本（上游 767 行，两者 DIFF），不是死代码。
- **未引用 locale 键 2 个（4 行）**：`src/client/locales.ts` 的 zh/en 字典各 77 个键、键集一致。对每个键在 `src`/`tests` 按字面量与模板前缀（`pet.rank.name.`、`pet.gameplay.stat.`、`pet.gameplay.currency.`、`pet.gameplay.`）检索，只有 `pet.state.loading`（zh 23 / en 103）与 `pet.state.error`（zh 24 / en 104）零引用。`pet.gameplay.buy`（zh 39 / en 119）在 `src/client/gameplay-hud.tsx:342` 的 `tr('pet.gameplay.' + name)` 动态回退路径上，`name` 来自 `declaredModes(def)`（`src/gameplay.ts:691-696`，包含 `sleep` 与 manifest 自定义 modes），因此不判死，只作为条件上限 2 行。
- **未引用本地顶层声明为 1 处**：除 `assetUrl` 外，对 `src`/`shared`/`scripts`/`benchmarks`/`tests` 的全部顶层 `const/let/var/function/type/interface/class/enum` 做全仓引用计数，无其他零引用项；测试文件里也没有 `it.skip`/`describe.skip`/`it.todo`/`it.only`/`test.skip`（复核命令见文末）。
- **已排除的“仅本文件使用的导出”**：424 个导出中有约 90 处只在本文件使用（如 `PetSettingsCardProps`、`CardCopyKey`、`FieldSpec` 等内部类型）；删 `export` 关键字不减少行数，不计入可减行数。

### duplication

- **归一化扫描规则**：对 tracked `src`/`tests`/`scripts` 的 TS/TSX/MJS 做函数体归一化（压缩空白、函数名替换为 N、MD5 分组）与 5 行滑窗重复统计；对 CSS 按规则体归一化分组。
- **isRecord 5 份、unknownKeys 3 份**：`isRecord`（3 行）在 `src/manifest-v2.ts:130-132`、`src/gameplay.ts:131-133`、`src/decoration.ts:36-38`、`src/voice-pack.ts:57-59`、`src/client/renderers/frames2d.ts:42-44`；`unknownKeys`（3 行）在 `src/manifest-v2.ts:134-136`、`src/gameplay.ts:135-137`、`src/decoration.ts:40-42`。`src/http.ts:84-86` 的 `isJsonObject` 函数体相同，但属于 vendored shared 副本，保持不动。抽到 `src/object-guard.ts`：删除 24 行，新增约 7 行模块 + 5 行 import，净省约 12 行。
- **boundedString 2 份**：`src/announce.ts:25-30` 与 `src/panel-actions.ts:36-41` 逐字符相同（6 行 × 2）；抽公共模块净省约 4 行。
- **正则/扩展名常量重复（净省 0 行）**：`PET_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/` 出现在 `src/decoration.ts:24`、`src/manifest-v2.ts:90`、`src/registry.ts:204`，`src/gameplay.ts:101` 的 `KEBAB` 与 `src/manifest-v2.ts:289` 的 `FRAMES2D_TRACK_NAME` 字面相同；`PATH_SEGMENT_PATTERN` 在 `src/decoration.ts:25`、`src/manifest-v2.ts:91`、`src/registry.ts:205`，`src/routes.ts:21` 的 `PREVIEW_PATTERN` 字面相同；`FRAMES2D_IMAGE_EXTENSIONS` 在 `src/manifest-v2.ts:294` 与 `src/registry.ts:448` 相同。合并共删 10 行，但要新增 1 个约 5 行的常量模块和 6 行 import，净省约 0 行（甚至 -1）。`src/remarks.ts` 未发现与上述同名的 helper 重复，`src/routes.ts` 只共享 `PATH_SEGMENT_PATTERN` 字面值。
- **测试样板（stale-tests）**：`tests/service-enabled.spec.ts` 共 1,318 行、45 个 `it`，全部 45 个用例都以相同的 6 行脚手架包住 `try/finally`（`const ctx = new Context()`、`const dir = tempDir()`、`try {`、`const service = new PetService(...)`、`} finally {`、`rmSync(dir, { recursive: true, force: true })`，合计 270 行），其中 35 个用例还紧跟一行 `const session = makeSession(...)`。抽成 `withService` 后，每个用例的 8 行（含结尾 `}`）变为 2 行回调开闭（或 7 行变 2 行），毛省约 260 行，扣掉 helper 约 20 行与 import 1 行，净省约 240 行；保守取 200 行。
- 5 个路由/资产测试共享同一段 `createServer` + 精确/前缀路由分发 + 404 样板：`tests/routes.spec.ts:55-75`、`tests/gameplay.spec.ts:100-120`、`tests/panel-actions.spec.ts:34-47`、`tests/asset-security.spec.ts:46-63`、`tests/live2d-assets.spec.ts:25-41`；`tests/static-cache.spec.ts:24-30` 也有自己的 `serve`。抽到 `tests/support/pet-server.ts` 净省约 30 行（上限 50）。
- `fixtureRegistry` 在 `tests/service-enabled.spec.ts:18-38`（22 行）、`tests/pet-host-settings.spec.ts:23-43`（21 行）、`tests/pet-visibility-authority.spec.ts:10-25`（16 行）重复，共 59 行；参数化公共 helper 后净省约 20 行（上限 30）。
- 5 行滑窗重复最高的跨文件测试对：`tests/gameplay.spec.ts` 与 `tests/routes.spec.ts` 26 个窗口、`src/client/PetDockEntry.test.tsx` 与 `src/client/index.test.tsx` 21 个、`src/client/PetDockEntry.test.tsx` 与 `src/client/gameplay-hud.test.tsx` 18 个；文件内重复最高为 `src/client/PetSprite.test.tsx`（264）、`tests/service-enabled.spec.ts`（57）、`src/client/gameplay-hud.test.tsx`（44）。这些窗口主要是 fixture 与断言模板，只做 helper 合并、不改断言。
- 已排除的误报：`src/client/PetSprite.test.tsx:13` 与 `src/client/gameplay-hud.test.tsx:48` 的 `petDefinition` 名字相同但内容不同（一个是 sprite2d 鲸鱼娘，一个是 frames2d Miku）；`src/client/index.test.tsx:74` 的 `fakeContext`（126 行）与 `src/client/settings-registration.test.ts:4` 的 `makeCtx`（51 行）结构不同，不合并；c6e6f20 新增的 `tests/bugfix-pbt-affinity.spec.ts:52-61` 里的 `clampPoints`/`cooldownActive` 是属性测试的独立参考实现（分别复刻 `src/affinity.ts:154` `clamp`、`:148` `isOnCooldown`），不改为 import 生产函数，以免削弱测试独立性。

### stale-tests

- **skip/todo/only 为 0**：在 `src/**/*.test.*`、`tests/*`、`scripts/*` 搜索 `it.skip`、`describe.skip`、`it.todo`、`it.only`、`test.skip` 全部 0 命中；没有“已无行为证据”的整文件测试。
- 测试总行数：src 内联测试 36 文件 8,704 行 + `tests/` 27 文件 5,998 行（含 `tests/support/pbt.ts` 252 行、5 个 `tests/bugfix-pbt-*.spec.ts` 959 行与 `tests/static-cache.spec.ts` 169 行）+ scripts 测试 2 文件 297 行 = **14,999 行**（占代码口径 48.1%）。`tests/service-enabled.spec.ts` 1,318 行、`src/client/PetSprite.test.tsx` 1,530 行、`src/registry.test.ts` 1,094 行等覆盖行为状态机、事件投影、安全边界、资产路由与客户端渲染，不能作为删减项。
- 只合并重复 setup/helper（候选 10-13）净省约 265 行（上限 345 行），断言、标题、用例数不变；`tests/static-cache.spec.ts`（169 行）的 `serve`/`hit` 可并入共享测试 helper，不删减其断言；5 个 bugfix PBT spec 与 `tests/support/pbt.ts` 是 c6e6f20 新增的历史缺陷回归/性质测试，属于行为证据，不列为删减。
- `tests/affinity-pbt.spec.ts:11-20` 与 `tests/gameplay-pbt.spec.ts:6-15` 仍各自定义 10 行 `mulberry32`；`tests/support/pbt.ts`（252 行）已入库并提供 `createPrng`，5 个 bugfix PBT spec 已经 import 它，旧的两个 PBT spec 可改用 `createPrng`（候选 13），净省约 15 行。

### styles

- **未使用类 0**：见 dead-code 第 4 条。CSS 类全部被 `css.xxx` 或测试断言引用，且没有 `css[...]` 动态取值，因此不需要担心动态类误杀。
- **同文件重复声明体（高风险、可选）**：按“同一 CSS 文件内声明体压缩空白后完全一致”归组，`src/client/pet.module.css` 7 组（约 31 行冗余，如 `.bubbleMore:focus-visible` / `.bubbleClickable:focus-visible` / `.action:focus-visible` / `.summon:focus-visible` 的 4 份同体，以及 4 组 keyframes/动画声明），`src/client/settings-card.module.css` 5 组（约 15 行，如 `.header:hover .mark, .cardOpen .mark` 与 `.reset:hover:not(:disabled)`、`.chevronOpen` 与 `.selectChevronOpen` 的同体），`src/client/settings-section.module.css` 0 组。合并会改变规则顺序与层叠关系，必须逐组拆分并在真实 DSH Web GUI 以同视口/主题抓 Before/After 截图，故只列可选上限 46 行。

### legacy

- **v1 manifest 兼容层（约 421 行，保守按 400）**：`src/manifest-v2.ts:504-539` 的 `compatV1` 与 `:621-626` 的 `petManifestVersion === undefined` 分支；`src/registry.ts:317` 的 `spriteVersionNumber === 2` 判定、`:349-369` 的 `flattenV2Sprite2d`、`:667-674` 的 v1 兼容分支；`scripts/dsh-pet-migrate-v2.mjs` 116 行 + `scripts/dsh-pet-migrate-v2.test.mjs` 124 行（v1 迁移工具与测试）；`scripts/dsh-pet.cjs:106-108` 的 v1-compat 提示；`src/manifest-v2.test.ts:62-111`（50 行 v1 兼容测试）、`src/registry.test.ts:497-545`（49 行 v1 兼容测试）、`scripts/dsh-pet.test.mjs:73-79`（7 行）。删除意味着不再加载没有 `petManifestVersion` 的旧 `pet.json`，并移除迁移工具，需产品明确“停止支持 v1 数据”。README.md:81/86/91、README.zh.md 对应段落也描述该兼容，需同步改文档。
- **legacy `activity/status` 事件（约 50 行）**：`src/service.ts:369-381` 的旧事件投影分支与 `:689-691` 的 `rewardLegacyTurn`；`src/ledger.ts:43,162-168` 的 `lastLegacyTurnRewardAt` 与 `rewardLegacyTurn`；`tests/service-enabled.spec.ts:43-47` 的模块声明、`:199-207` 的 `activity()` 构造器、`:871-890` 的“keeps legacy activity rewards without double-counting official turns”。README.md:328 明确称其为兼容输入，删除会改变旧宿主的计分行为。
- **旧扁平 `name` 迁移（约 15 行）**：`src/persist.ts:81-82` 的 `PetPersistDocument` 中 `name?: unknown`、`:186-188` 从旧 `parsed.name` 回填到 `names[petId]`；`tests/service-enabled.spec.ts:1064-1074` 的迁移测试。删除会让旧 `$DSH_HOME/pet.json` 里只保存了扁平名字的用户丢名字。
- **legacy pairing/loopback 与旧宿主挂载（不建议单方面删）**：`src/pair-access.ts`（95 行，其中 `remoteWebUiPairing` 兼容查找约占 40 行）、`src/loopback.ts`（72 行）与 `src/client/web-extension-page.ts`（129 行，其中 integrated/legacy 双 seat 逻辑在 54-110 行约占 35 行）都属于 dsh-web shared 的 vendored 副本；但本仓库的拷贝与 dsh-web 当前 shared 已 DIFF（例如 `src/http.ts` 127 vs 上游 81、`src/pair-access.ts` 95 vs 61、`src/client/settings-form.ts` 326 vs 382、`src/client/settings-card.module.css` 741 vs 767、`src/client/PluginSettingsCard.tsx` 635 vs 680、`src/client/web-extension-page.ts` 129 vs 134、`src/loopback.ts` 72 vs 74、`src/mount-once.ts` 142 vs 104、`src/dsh-home.ts` 42 vs 44、`RangeBubble.tsx` 126 vs 131、`SegmentGroup.tsx` 58 vs 63），且 dsh-web 的 `scripts/sync-shared.mjs` 不写卫星仓。删除这些回退等于改变 LAN 访问控制/旧宿主兼容行为，必须由 dsh-web shared 与产品共同决定后跨仓库同步，不在 dsh-pet 单方面删除。

### docs/pr-evidence

- `docs/pr-evidence/` 7 个文件共 2,703 行（占文本口径 6.51%）：`deep-chan-pr-15/desktop.png` 1,239 行、`deep-chan-pr-15/NOTES.md` 31 行；`jyn-loli-pr-16/jyn-loli-settings.png` 1,078 行、`jyn-loli-picker.png` 277 行、`NOTES.md` 44 行、`live-gui-pets.txt` 15 行、`picker-options.txt` 19 行。PNG 共 2,594 行、约 748 KB。
- 两份 `NOTES.md` 都写明这是 review material、插件不读取、`docs/` 不在 `package.json` 的 `files` 白名单内，且“Drop the directory before merge if you would rather not carry it”。但 `docs/release-notes/v0.4.7.md:23`、`v0.4.8.md:21` 记录了目录新增，`.agents/notes/implemented/process/2026-11-05-pet-intake-round.md:19` 引用了 `docs/pr-evidence/`，属于文档/证据决策，不是代码删减。

### assets 与 npm files / market

- `assets/` 共 3,630 文件、1,280,449 行：二进制 3,613 文件 1,277,775 行 + 文本 17 文件 2,674 行（12 只宠物的 `pet.json`、`voice.json`、`decoration.json`、README/LICENSE）。
- `package.json` 的 `files` 白名单只发布 5 个资产目录：`assets/whale`、`assets/whale-refined`、`assets/ouo-neko`、`assets/blue-throated-bee-eater`、`assets/decorations`，共 39 文件 **45,816 行**（二进制 45,257 + 文本 559）。
- 不在 npm `files` 白名单的 8 个目录（doro、deep-chan、jyn、jyn-foxtail、jyn-loli、long-niang、miku、starry-doll）共 3,591 文件 **1,234,633 行**（占全量 93.40%；二进制 1,232,518 + 文本 2,115）。它们不是死资产：dsh-web 的 `market-inputs.lock.json` 的 `inputs.pet` 定义为 `{ submodule: "satellites/dsh-pet", path: "assets", target: "pet" }`，`scripts/market-fetch-inputs.mjs` 会把整个 `assets` 目录作为市场输入物化；`scripts/market-layout.test.mjs` 要求 pets.json 中的宠物带 `previews`；本仓库 `src/registry.ts` 与 `src/routes.ts` 也直接按目录扫描 `pet.json`、`thumb/`、`previews/` 并提供 `/pet/<id>/...` 路由。README.md:258 明确说明 jyn-loli 等只放仓库、不随 npm 包发布。
- 二进制资产按宠物：jyn 467,619、jyn-loli 376,018、doro 237,296、jyn-foxtail 60,244、miku 53,121、long-niang 18,033、deep-chan 16,555、ouo-neko 14,541、whale 10,793、whale-refined 9,980、blue-throated-bee-eater 9,941、starry-doll 3,632、decorations 2。按用途：`thumb/` 925,198、`previews/` 237,123、`spritesheet.webp` 57,061、`frames/` 58,391。

### benchmarks/pet

- tracked 5 文件 983 行：`benchmarks/pet/baseline.json` 386、`scenarios.mjs` 373、`run.mjs` 119、`bug-fix-matrix.md` 78、`ts-loader.mjs` 27；`package.json:18` 的 `bench:pet` 指向 `node benchmarks/pet/run.mjs`。工作树另有未跟踪 `benchmarks/pet/README.md` 89 行，不在基线内。
- `baseline.json` 中 22 个 `results[].id` 与 `scenarios.mjs` 的 22 个 `id` 一一对应，无陈旧场景条目；`run.mjs` 完全不读取 `baseline.json`（只有 `--out` 才写出结果），因此它只是提交在库的人工对照数据。删除它可省 386 行（候选 18），代价是失去固定基线数字；其余可执行代码 519 行与 `bug-fix-matrix.md` 78 行属于新增基准/回归矩阵文档，不建议删除。

## 不建议的大项（不可删或需产品决策）

| 大项 | 表面行数 | 不推荐/不可删理由 |
| --- | ---: | --- |
| 全部测试（src 测试 8,704 + tests 5,998 + scripts 测试 297） | 14,999 | 行为、并发、迁移、安全边界与 UI 回归证据，且含新增 5 个 PBT 回归 spec 与 tests/support/pbt.ts；skip/todo/only 为 0；删测试只改数字不减少产品复杂度 |
| assets 二进制（3,613 文件，webp/gif/png） | 1,277,775 | 内置宠物与市场分发内容；`thumb/` 是 frames2d 动画帧；`previews/` 被 market-layout 要求；dsh-web `market-inputs.lock.json` 消费整个 `assets/`，不能当死资产 |
| assets 中非 npm 白名单的 8 个目录 | 1,234,633 | 同上，market target `pet` 消费；README 与 `.agents` 记录其仓库内分发定位 |
| docs/pr-evidence（3 PNG + 4 文本） | 2,703 | 证据材料且 NOTES 自述可删，但 release notes 与 notes 引用目录；属于文档/证据决策，不是代码删减（候选 17） |
| docs/release-notes（31 个版本） | 1,228 | 已发布版本变更历史；删除会丢失版本兼容/升级说明 |
| README 三件套 + LICENSE + THIRD_PARTY_NOTICES | 1,168 | README.md 386 + README.zh.md 386 + README.i18n.yaml 6 + LICENSE 202 + THIRD_PARTY_NOTICES 188；文档同步与发布合规 |
| pnpm-lock.yaml | 2,854 | `.github/workflows/ci.yml` 使用 `pnpm install --frozen-lockfile --ignore-scripts`；删掉破坏可复现安装 |
| contracts（3 个 JSON schema） | 896 | `pet-manifest-v2.schema.json` 466、`voice-pack-v1.schema.json` 286、`status-decoration-v1.schema.json` 144；被测试读取/校验，且在 npm `files` 白名单内 |
| src 内 vendored 共享副本（11 个文件） | 2,493 | `http.ts`、`loopback.ts`、`pair-access.ts`、`mount-once.ts`、`dsh-home.ts`、`RangeBubble.tsx`、`SegmentGroup.tsx`、`settings-form.ts`、`settings-card.module.css`、`PluginSettingsCard.tsx`、`web-extension-page.ts`；独立仓库构建、设置卡与安全围栏依赖，且与 dsh-web shared 已 DIFF |
| shared（tsdown.client.ts + web-platform.ts） | 251 | 与 dsh-web shared 字节相同，`tsdown.config.ts` 直接 import 构建预设 |
| benchmarks/pet 可执行代码（run/scenarios/ts-loader） | 519 | 新增基准套件，22 个场景与 baseline 全匹配，无陈旧条目 |
| benchmarks/pet/bug-fix-matrix.md | 78 | c6e6f20 新增的历史缺陷回归矩阵文档；属于测试/证据资料 |
| .agents（8 文件） | 374 | 6 篇决策/过程记录 + 开发者 skill；属于维护上下文 |
| .github（5 文件） | 409 | CI、release、PR 评审路由与模板；删除改变发布/检查流程 |
| 其余 root 配置（package.json、tsconfig、tsdown、vitest、workspace 等） | 509 | 构建、类型检查、测试与挂载入口；`package.json` 的 `files` 还是发布白名单（root 4,531 - 文档/许可 1,168 - lockfile 2,854 = 509） |
| 约 90 处仅本文件使用的 `export`（424 导出中除 4 个死导出外的同文件引用部分） | 0 | 删 `export` 关键字不减少行数，属于代码卫生 |
| 4 处未使用 import 说明符 | 0 | 同行多说明符，删除不减行 |
| `pet.gameplay.buy` locale 键 | 0（若不确认动态可删 2 行） | 位于 `tr('pet.gameplay.' + name)` 动态回退路径上，不判死 |

## 50% 目标可达性量化论证

目标与缺口（三种口径）：

| 口径 | 基线 | 50% 门槛（剩余 ≤） | 需删 ≥ | 保守 324 后剩余 | 距门槛 | 全可选 4,011 后剩余 | 距门槛 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 全量（含二进制） | 1,321,882 | 660,941 | 660,941 | 1,321,558 | 660,617 | 1,317,871 | 656,930 |
| 文本（剔除二进制） | 41,513 | 20,756 | 20,757 | 41,189 | 20,433 | 37,502 | 16,746 |
| 代码（src+tests+scripts+shared+contracts） | 31,193 | 15,596 | 15,597 | 30,869 | 15,273 | 27,182 | 11,586 |

注：全量 1,321,882 为偶数，剩余必须 ≤660,941（删 ≥660,941）；文本 41,513 与代码 31,193 为奇数，删除一半以上即剩余 ≤20,756 / ≤15,596，故需删 ≥20,757 / ≥15,597。

### 全量口径

二进制资产 1,280,369 行 = assets 1,277,775 + docs PNG 2,594，占 96.86%；文本 41,513 行占 3.14%。即便把全部文本与 docs PNG 都删掉（41,513 + 2,594 = 44,107 行），剩余 1,277,775 行，离 660,941 仍差 **616,834 行**；这 616,834 行只能从 1,277,775 行二进制资产里出（需再删 48.27% 的二进制）。在保留文本与保守删减 324 行的前提下，可选路径只有：

| 选项 | 删减（二进制资产） | 剩余 | 是否达标 | 代价 |
| --- | ---: | ---: | --- | --- |
| A. 删 jyn（467,619）+ doro（237,296）全部资产 | 704,915 | 616,643 | 是（删 53.4%） | 两只内置宠物在运行时与市场中消失 |
| B. 删 jyn（467,619）+ jyn-loli（376,018）全部资产 | 843,637 | 477,921 | 是（删 63.8%） | 两只 frames2d 大型宠物消失 |
| C. 删全部 `thumb/`（925,198） | 925,198 | 396,360 | 是（删 70.0%） | jyn、jyn-loli、doro、miku 四只 frames2d 宠物的动画帧全部消失（thumb 就是动画帧目录） |
| D. 只删全部 `previews/` + `spritesheet.webp` + `frames/` | 352,575 | 968,983 | 否（仍差 308,042） | 还要再删 thumb 或整只宠物，同时四只内置图集宠物与所有预览失效 |

结论：全量口径下 50% 的唯一来源是删除产品图片资产；不删产品行为时不可达。

### 文本口径

文本 41,513 行需删 20,757 行。保守删减 324 行（0.78%）后剩 41,189，仍差 20,433；全部可选上限 4,011 行（9.66%）后剩 37,502，仍差 16,746。进一步按“保留产品源码”的极限测算：

- 删光全部 14,999 行测试后剩 26,514，仍差 5,758；
- 再删光全部 docs（release-notes 1,228 + pr-evidence 2,703 = 3,931）、.agents 374、benchmarks 983，合计 20,287 行，剩余 21,226，仍差 470；
- 这 470 行只能继续删根目录文件（例如 pnpm-lock 2,854、README 三件套 778、LICENSE/THIRD_PARTY 390 等），等于把测试、文档、决策记录、基准、lockfile 全部删光，只保留源码与资产。
- 若坚持保留测试，则必须从生产代码与资产文本里删 20,757 行：例如删掉全部 src 生产 14,783 + 全部 contracts 896 + 全部 assets 文本 2,674 = 18,353，仍差 2,404（需再删 shared/scripts/root 等）。这已经是删除产品行为。

结论：文本口径 50% 不可达；它要求删掉几乎全部非产品文本（100% 测试 + 100% 文档 + 部分 lockfile/README/许可），或删除大量产品源码/清单。

### 代码口径（src+tests+scripts+shared+contracts = 31,193）

- 代码口径构成：src 生产 14,783（64 文件）+ src 测试 8,704（36 文件）+ tests 5,998（27 文件）+ scripts 生产 264 + scripts 测试 297 + shared 251 + contracts 896 = 31,193。
- 需删 15,597 行才能剩 ≤15,596 行。保守 324 行后剩 30,869；全部可选 4,011 行后剩 27,182。
- 即使删光全部测试（8,704 + 5,998 + 297 = 14,999 行，占代码 48.1%），剩余 16,194 行 = 14,783 src 生产 + 264 scripts 生产 + 251 shared + 896 contracts，仍比 15,596 高 **598 行**。也就是说，必须再把 598 行生产代码删掉（占 src 生产 14,783 的 4.0%），而且此时测试保障为零。
- 换言之，代码口径 50% 的充分必要条件是“删光所有测试 + 削减至少 598 行生产代码/契约”；这与“不删产品行为/测试保障”直接冲突。

**总结论**：在不删产品行为、不降测试/文档保障的前提下，全量、文本、代码三种口径的 50% 目标全部不可达；可安全删减仅 324 行（全量 0.025%、文本 0.78%、代码 1.04%）。`src` 已是高度去重的单包（唯一跨文件重复 helper 合计约 16 行、无未使用 CSS 类、仅 2 个未引用 locale 键、0 个 skip/todo 测试），删减空间来自测试 setup 合并（265 行）和 5 处死声明（43 行），而不是可以成倍压缩的重复实现。

## 验证命令图例

- **V-type**：`pnpm typecheck`（`tsc -b --pretty false && tsc -p tsconfig.test.json --pretty false`）
- **V-test**：`pnpm test`（`vitest run`）
- **V-scripts**：`node --test scripts/dsh-pet-migrate-v2.test.mjs scripts/dsh-pet.test.mjs`
- **V-build**：`pnpm build`（`tsc -b && tsdown`）
- **V-cli**：`node scripts/dsh-pet.cjs validate assets/whale`（或任一 `assets/<id>`；验证清单/资产校验 CLI）
- **V-bench**：`node benchmarks/pet/run.mjs --filter=registry,route,service --iterations=5`（与 `benchmarks/pet/baseline.json` 同机比较中位数；改动 `src/registry.ts`、`src/routes.ts`、`src/service.ts` 时必跑）
- **V-ui**：`pnpm build` 后在真实 DSH Web GUI 中以同一视口/主题抓 Before/After 截图并逐项比对（任何 CSS 改动不可只靠 jsdom 测试判定）
- **V-all**：`node --test scripts/dsh-pet-migrate-v2.test.mjs scripts/dsh-pet.test.mjs && pnpm typecheck && pnpm test && pnpm build`（与 `.github/workflows/ci.yml` 的四步一致）

## 执行顺序建议

1. 零行为风险：候选 1-6（4 处未引用导出 35 行 + `assetUrl` 4 行 + 2 个 locale 键 4 行；import 卫生 0 行），单独提交，跑 V-type、V-test；改动 `src/registry.ts` 的候选用 V-bench 复核。
2. 测试 setup/helper 合并：候选 10-13（保守 265 行，上限 345 行），只抽 helper，断言、标题与用例数不变，跑 V-test；把 `tests/affinity-pbt.spec.ts:11-20` 与 `tests/gameplay-pbt.spec.ts:6-15` 的 `mulberry32` 切到已入库 `tests/support/pbt.ts` 的 `createPrng`。
3. 共享 helper 与常量卫生：候选 7-8（净省 16 行，跑 V-type、V-test），候选 9（0 行，仅维护性，可选）。
4. 需产品/文档/维护决定：候选 17（docs/pr-evidence 2,703 行）先确认 release notes 与 `.agents` 引用是否保留；候选 18（baseline.json 386 行）由维护者确认是否保留提交基线；候选 14-16（legacy 465 行）需产品确认停止支持 v1 manifest/legacy 事件/旧扁平 name 后，再同步改 README.md、README.zh.md 与相关测试。
5. 不在本轮执行：候选 19（CSS 同文件重复声明 46 行，高风险，需 V-ui 同视口/主题 Before/After 截图）、候选 20（vendored legacy pairing/loopback/web-extension seat，需 dsh-web shared 与产品共同决定）以及“不建议的大项”中的任何整批删除。
6. 若产品仍要冲 50%，必须单独审批删除产品资产/行为：全量口径至少删 616,834 行二进制资产（约两只内置宠物）；文本口径需删光全部测试/文档后仍差 470 行；代码口径删光全部测试仍差 598 行生产代码。

## 复核命令

```sh
cd /home/zcl/code/dsh-web/satellites/dsh-pet
git rev-parse HEAD   # c6e6f203b4aeda7052acfdef6fe28fe9c58724a2

# 全部 tracked 文件行数（HEAD 快照，含二进制换行字节）：1321882
git ls-files -z | while IFS= read -r -d '' f; do git show "HEAD:$f" | wc -l; done | awk '{s+=$1} END {print s}'
# 或等价（HEAD 树拼接）：git archive HEAD | tar -xO | wc -l

# 按顶层类别统计（HEAD 快照）
git ls-files -z | while IFS= read -r -d '' f; do printf '%s\t%s\n' "$(git show "HEAD:$f" | wc -l)" "$f"; done | awk -F'\t' '{split($2,a,"/"); k=a[1]; s[k]+=$1; n[k]++} END {for (k in s) printf "%s\t%d files\t%d lines\n", k, n[k], s[k]}' | sort

# 死声明（应只命中定义行）
git grep -n -w 'AFFINITY_RANKS_EN\|secretField\|readBoundedJson\|asJsonObject\|assetUrl' HEAD -- .
# 未引用 locale 键（应只命中 locales.ts）
git grep -n 'pet.state.loading\|pet.state.error' HEAD -- src tests
# CSS 未使用类检索（全仓无 css[...] 动态取值）
git grep -n 'css\[' HEAD -- src tests   # 0 命中
# 跳过/待办测试应为 0
git grep -n -E 'it\.skip|describe\.skip|it\.todo|it\.only|test\.skip' HEAD -- 'src/*.test.*' 'src/**/*.test.*' 'tests/*' 'scripts/*'

# 二进制资产与文本口径
git ls-files -z assets | while IFS= read -r -d '' f; do git show "HEAD:$f" | wc -l; done | awk '{s+=$1} END {print s}'   # 1280449（含 17 个文本 json/md/license）
git ls-files -z docs/pr-evidence | while IFS= read -r -d '' f; do git show "HEAD:$f" | wc -l; done | awk '{s+=$1} END {print s}'   # 2703

# 每只宠物二进制资产行数（用于 50% 论证）
for d in $(git ls-files 'assets/*' | cut -d/ -f2 | sort -u); do printf '%-26s ' "$d"; git ls-files -z "assets/$d" | while IFS= read -r -d '' f; do case "$f" in *.webp|*.gif|*.png) git show "HEAD:$f" | wc -l;; esac; done | awk '{s+=$1} END {print s}'; done

# benchmarks 的 22 个场景与 22 个 baseline id
git show HEAD:benchmarks/pet/scenarios.mjs | grep -c "^    id: '"   # 22
grep -c '"id":' benchmarks/pet/baseline.json   # 22

# dsh-web 市场输入消费 dsh-pet assets
grep -n -A4 '"pet"' /home/zcl/code/dsh-web/market-inputs.lock.json
# npm files 白名单
sed -n '/"files"/,/]/p' package.json
```

## 本轮已执行删减（Lead，提交 4a13aa9）

按候选表执行了零行为风险项与测试脚手架合并：

| 候选 | 执行内容 | 净变化 |
| --- | --- | ---: |
| 1 | 删除 `src/affinity.ts` 未引用导出 `AFFINITY_RANKS_EN` | -11 |
| 4 | 删除 `src/registry.ts` perf 重构后未引用的本地 `assetUrl` | -4 |
| 5 | 删除 `src/client/locales.ts` 未引用键 `pet.state.loading`/`pet.state.error`（zh/en 各 2 条） | -4 |
| 6 | 清理 4 处未使用 import 说明符（两个 scripts 测试、`src/client/index.ts`、`src/index.test.ts`） | 0 |
| 10 | `tests/service-enabled.spec.ts` 45 个用例的 `Context`/tempDir/finally 清理脚手架抽为 `withService` 帮助函数，断言、标题与用例数不变 | -171 |
| 合计 | `git show --stat 4a13aa9`：8 files changed, 106 insertions(+), 299 deletions(-) | -193 |

执行后复核：`pnpm typecheck`、`pnpm test`（68 files / 806 tests passed）、`node --test scripts/dsh-pet-migrate-v2.test.mjs scripts/dsh-pet.test.mjs`（22 passed）、`pnpm build` 全部通过；`node benchmarks/pet/run.mjs` 性能结果见 `after.json`。

未执行项与原因：
- 候选 2（`secretField`）：保留。审计后新增的 `tests/invariants-client.spec.ts` 直接导入并测试该函数，不再是未引用导出。
- 候选 3（`src/http.ts` 两个未引用导出）：跳过。该文件头明确标注为 `shared/host/http.ts` 的生成副本且要求不手改；修改需回到 dsh-web shared 源并重新同步。
- 候选 7-9、11-13（共享 helper/常量/测试 server 样板，合计约 81 行）：未执行；均为零行为风险的卫生项，留给后续维护批次，不影响 50% 结论。
- 候选 14-16（legacy 兼容层约 465 行）与候选 17（docs/pr-evidence 2,703 行）、候选 18（baseline.json 386 行）：需产品/文档/维护决定，未执行。
- 候选 19-20（CSS 同文件重复声明合并、vendored legacy 安全/挂载副本）：高风险或需上游协同，未执行。

行数口径复核（`git ls-files` + 逐文件换行计数，HEAD 4a13aa9）：
- 8c877ec 基线：1,319,294 全量 / 38,925 文本 / 29,589 代码（3,834 文件）。
- 4a13aa9 执行后：1,326,020 全量 / 45,651 文本 / 34,481 代码（3,854 文件）。文本/代码增长来自本轮新增的 13 个属性/不变量/静态缓存测试与 pbt helper 文件、基准套件及审计矩阵/登记册文档；纯删减提交 4a13aa9 自身净 -193 行。
- 50% 结论不变：全量口径不删内置宠物二进制资产则删光全部文本+PNG 仍差 616,834 行；文本口径删光全部测试仍差 5,758 行（再删光 docs/.agents/benchmarks 仍差 470 行）；代码口径删光全部测试后仍超一半 598 行。

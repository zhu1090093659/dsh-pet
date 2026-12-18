# dsh-pet 隐式不变量登记册

范围：`/home/zcl/code/dsh-web/satellites/dsh-pet` 独立仓库当前 HEAD `c6e6f20`（其 src 与 `51caef9` 相同）的 host + client 纯逻辑：`src/affinity.ts`、`treats.ts`、`remarks.ts`、`state.ts`、`persist.ts`、`manifest-v2.ts`、`registry.ts`、`gameplay.ts`、`decoration.ts`、`model3.ts`、`image-dimensions.ts`、`voice-pack.ts`、`chatter.ts`、`event-projection.ts`、`routes.ts`、`http.ts`、`access.ts`、`loopback.ts`、`pair-access.ts`、`panel-actions.ts`、`mount-once.ts`、`dsh-home.ts`、`ledger.ts`、`service.ts`、`client/sequences.ts`、`client/spritesheet.ts`、`client/phase-stream.ts`、`client/work-tick-gate.ts`、`client/settings-form.ts`、`client/pet-store.ts`、`client/renderers/frames2d.ts`。未修改任何 src 或既有测试文件。

说明：本次审计与新增测试落盘期间仓库内存在并行改动（`51caef9` perf 提交与 `c6e6f20` 测试矩阵提交）；本登记册的锚点与反例输出均按当前 HEAD `c6e6f20` 的源码实测/核对。登记册与测试落盘时的 21 条 counterexample 已在提交 021b67b 全部修复，回归测试见 `tests/counterexample-pbt.spec.ts`（25 条用例）；明细表中的 file:line 锚点为 c6e6f20 审计快照，符号名与测试标题为准。

状态定义：
- `existing-test`：仓库既有测试（含 `tests/bugfix-pbt-*.spec.ts`、`tests/static-cache.spec.ts` 等当前 HEAD 已有用例）已覆盖该不变量，已核对测试文件名与用例标题。
- `new-pbt`：由本次新增的 `tests/invariants-*.spec.ts` 使用 `tests/support/pbt.ts` 的 `forAll`/`arb`（固定 seed + shrinking）证明。
- `exhaustive`：由本次新增测试对小域做穷举（枚举表、路径组合、操作序列或字段值表）证明。
- `static-audit`：只能静态推理（私有闭包/内部计数不可观测），已在验证方式列写明推理链路，未冒充已自动化证明。
- `counterexample`：审计时在当前 HEAD 实测到实现与不变量偏差；本轮 21 条均已修复并转为 `fixed`，原始最小复现保留在反例章节。
- `fixed`：原 counterexample 已在提交 021b67b 修复，并由 `tests/counterexample-pbt.spec.ts` 的属性测试回归覆盖。

## 统计

| 项目 | 数量 |
| --- | --- |
| 不变量总数 | 93 |
| existing-test | 23 |
| new-test | 46 |
| 其中 new-pbt | 28 |
| 其中 exhaustive | 18 |
| static-audit | 3 |
| fixed（原 counterexample，提交 021b67b 修复） | 21 |
| counterexample | 0 |

## 不变量明细

说明：除模块内文标注的既有测试外，本册共引用 5 个新增测试文件（`tests/invariants-core.spec.ts`、`tests/invariants-gameplay.spec.ts`、`tests/invariants-assets.spec.ts`、`tests/invariants-host.spec.ts`、`tests/invariants-client.spec.ts`），共 48 条新用例，全部通过 `vitest`。


### affinity.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| AFF-01 | 数值钳位/恢复 | `affinityViewOf`、`applyInteraction`、`applyTurnReward` 对任意数值输入（含 NaN、±Infinity、负数、超过 AFFINITY_MAX）的输出点数恒为有限数且落在 [0, AFFINITY_MAX] | `src/affinity.ts:133-157,170,181-184,220-222` | 既有 `tests/bugfix-pbt-affinity.spec.ts`「operator sees the affinity view clamp arbitrary persisted points and cooldowns」「operator rewarded for a turn keeps the reward even from corrupt persisted points」；`tests/affinity-pbt.spec.ts`「recovers deterministically when persisted points are NaN or +/-Infinity」 | existing-test |
| AFF-02 | 状态机/冷却 | `applyInteraction` 的 accepted 与 `affinityViewOf` 的 petCooldown/feedCooldown 一致；冷却拒绝仅递增对应 rejects、不改 pets/feeds/points/lastAt 且 delta 为 0；接受时 delta 等于夹紧后的实际点数增量 | `src/affinity.ts:148-152,164-214` | 既有 `tests/affinity-pbt.spec.ts`「maintains [0, AFFINITY_MAX], delta conservation, and view/apply agreement under random clocks including rollbacks」；`src/affinity.test.ts`「rejects a pet inside the cooldown without mutating state」「clamps points at AFFINITY_MAX」 | existing-test |
| AFF-03 | 排序/单调 | `rankOf` 在自定义阶梯上返回 min <= points 的最高一级；points 单调不减时选中的阶梯下标不回退；emoji 恒取内置阶梯 | `src/affinity.ts:92-113` | 新增 `tests/invariants-core.spec.ts`「operator sees rankOf follow the highest declared threshold monotonically」（forAll，固定 seed，含 shrinking） | new-pbt |
| AFF-04 | 错误容忍/非有限数 | 非有限或负的持久化交互计数经 `countedRemark` 仍回落到内置首句，reaction 恒为非空字符串；`applyTurnReward` 点数仍钳位 | `src/affinity.ts:159-162,216-223` | 新增 `tests/invariants-core.spec.ts`「operator sees non-finite lifetime counters still yield a defined comment」 | new-pbt |

### treats.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| TRT-01 | 资源上限/守恒 | 合法配置（turnsPerTreat>=1、timeTreatMs>=1、maxTreats>=0）下 `settleTreatGrants` 的 gained 等于工作与时间整周期之和且非负；stock 落在 [0, maxTreats] 不减；无收益且锚已存在时返回同一 ledger 对象；首轮无收益仅启动时间锚不回填 | `src/treats.ts:33-61` | 既有 `src/treats.test.ts`「grants one treat per 30 completed turns (10x difficulty)」「grants time-output treats per 300-minute period (10x difficulty)」「starts the time clock on a zero-gain settlement so later time output accrues (anchor deadlock)」「caps stocked treats at maxTreats」「reports gained=0 and returns the same ledger when nothing is due」「ignores a negative turns delta (corrupt persistence)」 | existing-test |
| TRT-02 | 解析/边界 | `consumeTreat` 在 stock <= 0 时返回 `{ok:false}` 且不产出新 ledger；stock>0 时返回 ok 且 stock 恰减 1，不修改输入对象 | `src/treats.ts:64-69` | 新增 `tests/invariants-core.spec.ts`「operator sees consumeTreat refuse non-positive stock and decrement integral stock by one」（-3..25 小域穷举） | exhaustive |
| TRT-03 | 数值钳位/守恒 | 合法配置与随机时钟（含回拨）下 `settleTreatGrants` 的 stock 恒为有限数且位于 [0, maxTreats]，gained 有限非负且与公式一致，两个锚字段有限 | `src/treats.ts:33-61` | 新增 `tests/invariants-core.spec.ts`「operator sees valid treat settlements keep stock bounded and gained non-negative」 | new-pbt |
| TRT-C1 | 非有限数/非法配置 | 非法配置（turnsPerTreat=0/NaN、timeTreatMs=0、maxTreats 为负或 NaN）下 settle 结果仍应有限且处于 [0,maxTreats] | `src/treats.ts:29-31,39-58` | 已修复；tests/counterexample-pbt.spec.ts「operator settling treats keeps every ledger field finite and bounded for arbitrary configs and inputs」 | fixed |
| TRT-C2 | 边界/整数性 | treats 库存应保持整数且消费不得为负；持久化加载不应保留小数库存 | `src/treats.ts:64-69, src/persist.ts:170` | 已修复；tests/counterexample-pbt.spec.ts「operator consuming an arbitrary treat stock never yields a negative or non-finite balance」、tests/counterexample-pbt.spec.ts「operator loading a persisted file with array maps ignores them instead of importing numeric keys」 | fixed |

### remarks.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| RMK-01 | 解析/资源上限 | `normalizePetRemarks` 仅保留已知 slot、每 slot 1..64 条非空行、每行截断到 120 字符，丢弃非字符串行；无可用 slot 返回 undefined 并给出 warning | `src/remarks.ts:116-144` | 新增 `tests/invariants-core.spec.ts`「operator sees normalized remarks keep bounded pools on known slots」 | new-pbt |
| RMK-02 | 优先级合并/轮转 | `RemarkPicker` 每 slot 独立按 pet 自定义 > voice 覆盖 > 内置池选取；`pick` 按池长轮转；`pickAt` 将计数取整并夹紧到 >=0 后对池长取模 | `src/remarks.ts:146-179` | 既有 `src/remarks.test.ts`「picks the built-in pool round-robin, per slot, deterministically」「cycles back to the start after exhausting a pool」「lets a custom slot override only its own pool」「layers pet custom lines over voice pack lines, falling back to built-ins (#1226)」 | existing-test |
| RMK-C1 | 非有限数/类型契约 | `RemarkPicker.pickAt` 返回类型为 string，非有限计数也应回落内置文案；`PetLedger.interact` 的 reaction 对非有限持久化计数不应变成 undefined | `src/remarks.ts:176-179, src/ledger.ts:206-213` | 已修复；tests/counterexample-pbt.spec.ts「operator interacting with corrupt affinity counters still gets a defined reaction and finite state」 | fixed |
| RMK-C2 | 幂等/往返 | `normalizePetRemarks` 输出行应已 trim 且再次归一化保持幂等（先 trim 再 slice 到 120 会留下尾部空白） | `src/remarks.ts:131-136` | 已修复；tests/counterexample-pbt.spec.ts「operator normalizing arbitrary remark lines is idempotent and free of edge whitespace」 | fixed |

### state.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| ST-01 | 集合/枚举 | 9 个 PetAnimation 经 `rowOf` 双射到 0..8；7 个 ActivityPhase 经 `animationForPhase` 全部映射到已知动画且互不冲突 | `src/state.ts:2-61` | 新增 `tests/invariants-core.spec.ts`「operator sees every animation map to a distinct spritesheet row and every phase map to a known animation」（小域穷举） | exhaustive |
| ST-02 | 状态机 | done 在 celebrateMs、failed 在 failureMs 之后（>= 边界）动画回落 idle 且清空气泡；未 settle 时 bubble 取 phrase ?? line；idle 永不冒泡；onSessionDisposed 重置全部字段 | `src/state.ts:80-119` | 既有 `src/state.test.ts`「celebrates for celebrateMs after done, then settles to idle」「shows failure briefly, then clears its bubble」「shows the phrase bubble when present, else the line」「never bubbles a settled idle session, even with a projected line」「resets on session dispose」 | existing-test |
| ST-03 | 状态机/时间边界 | 随机 phase、时钟偏移（含回拨）、phrase/line 下，render 的 animation 仅在 idle 或 done/failed 到达阈值时为 idle，bubble 在 settled 时为 undefined 否则为 phrase ?? line，animationStartedAt 等于 now | `src/state.ts:101-119` | 新增 `tests/invariants-core.spec.ts`「operator sees the pet state machine settle only at its threshold and bubble only while unsettled」 | new-pbt |

### persist.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| PST-01 | 解析/默认值 | `loadPetPersist` 在文件缺失、坏 JSON、顶层 null/数组/字符串/数字或空对象时返回与 `emptyPersist()` 完全一致的基线 | `src/persist.ts:152-201` | 新增 `tests/invariants-core.spec.ts`「operator loading a non-object persist document gets the empty baseline」（含 8 种文档穷举）；既有 `src/persist.test.ts`「falls back to defaults when the file is missing」「falls back to defaults on corrupt JSON」 | exhaustive |
| PST-02 | 数值钳位/容错 | 任意 JSON 形状文档加载后：display.size 为 [32,1024] 整数、right/bottom 为 [0,10000] 整数、bubbleScale 为 [0.5,2] 有限数、affinity.points 有限且在 [0,AFFINITY_MAX]、计数器在 [0,MAX_SAFE_INTEGER]、treats 在 [0,20]、names 值 1..20 字符、skins 非空、gameplay stats [0,1e6]、currencies 为 [0,9999999] 整数、mode 为 null 或 1..24 字符串、settledAt 在界内、carry 非负有限 | `src/persist.ts:84-197` | 新增 `tests/invariants-core.spec.ts`「operator loading arbitrary persisted documents always gets bounded fields」 | new-pbt |
| PST-03 | 解析-序列化往返 | `savePetPersist` 通过同目录临时文件 rename 写入；对规范数据 load -> save -> load 往返一致 | `src/persist.ts:203-209` | 既有 `src/persist.test.ts`「round-trips a saved persist file」 | existing-test |
| PST-04 | 默认值/数值钳位 | `bubbleScaleFor` 对非有限 size/bubbleScale 回落基线，输出四舍五入到两位且位于 [10/12, 24/12] | `src/persist.ts:39-48` | 既有 `src/persist.test.ts`「follows the pet size and stays inside the readable band (#1549)」「keeps the baseline when a host omits or corrupts the bubble scale (#1549)」 | existing-test |
| PST-C1 | 容错/容器类型 | names/skins/gameplay 只接受普通对象映射，数组不应作为记录导入其下标键 | `src/persist.ts:86,98,117` | 已修复；tests/counterexample-pbt.spec.ts「operator loading a persisted file with array maps ignores them instead of importing numeric keys」 | fixed |
| PST-C2 | 往返/幂等 | load -> save -> load 应对任意加载结果幂等（name 先 trim 后 slice 到 20 会在截断处保留尾部空白，第二次加载再 trim 导致变化） | `src/persist.ts:84-92,185-188` | 已修复；tests/counterexample-pbt.spec.ts「operator round-tripping an overlong persisted name is idempotent and drops the cut trailing space」 | fixed |

### ledger.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| LED-01 | 幂等/单调 | `rewardTurn` 按 session 维护高水位，仅 turn 严格大于历史时奖励一次并返回 true；相同或更低 turn 返回 false 且不改变状态；`forgetSession` 清除高水位后可重新奖励 | `src/ledger.ts:72-74,153-160,170-177` | 新增 `tests/invariants-core.spec.ts`「operator sees rewardTurn award only strict high-water turns per session」；既有 `src/ledger.test.ts`「rewards each completed turn once per session (idempotent)」「forgetSession re-arms a session so a repeated reward can award again」 | new-pbt |
| LED-02 | 资源上限/状态机 | feed 先结算 treats；冷却中拒绝不扣库存不增 feeds；空库存返回 noTreats 且不改点数/feeds；成功 feed 恰扣 1 库存并加 feedReward/feeds；pet 仅在非冷却时加 petReward/pets；点数恒在 [0,AFFINITY_MAX]，库存恒在 [0,maxTreats] | `src/ledger.ts:123-151,179-214` | 新增 `tests/invariants-core.spec.ts`「operator sees feed interactions conserve treat stock and reward only accepted feeds」 | new-pbt |
| LED-03 | 幂等/dirty 标志 | `setPetSkin` 对同值设置或清除不存在的皮肤为 no-op 不置 dirty；真正的设置/清除置 dirty；读取 `affinityView` 不置 dirty | `src/ledger.ts:66-70,97-109,216-218` | 既有 `src/ledger.test.ts`「stores and clears the per-pet skin selection」「a read of the view does not mark dirty (no settle on read)」 | existing-test |
| LED-C1 | 非有限数/资源上限 | `grantTreats`/`spendTreats` 对非有限 amount 应拒绝或回落有限值，不得返回成功并把库存写成 NaN | `src/ledger.ts:136-151` | 已修复；tests/counterexample-pbt.spec.ts「operator mutating treat stock with arbitrary amounts never stores non-finite values」、tests/counterexample-pbt.spec.ts「operator rewarding a turn with non-finite turn numbers or clocks is ignored」 | fixed |

### gameplay.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| GMP-01 | 数值钳位/幂等 | `clampGameplay` 将已声明 stats 夹入 [0,max] 并消除 NaN/±Infinity，将全部 currencies 取整并夹入 [0,9999999]，且重复调用幂等 | `src/gameplay.ts:728-744` | 既有 `tests/gameplay-pbt.spec.ts`「clampGameplay eliminates NaN, +/-Infinity and out-of-range stats and currencies」；`tests/bugfix-pbt-gameplay.spec.ts`「operator clamping arbitrary corrupt gameplay state lands in bounds and is idempotent」 | existing-test |
| GMP-02 | 时间/守恒 | `settleGameplay` 对非有限或 <=0 的 elapsed 返回 false 且不改状态；正常时更新 settledAt、decay 受 mode 与 sessionActive 影响、passiveIncome/restore 的 carry 余数留在 [0,interval)，两段结算合并等价于一段 | `src/gameplay.ts:746-798` | 既有 `tests/gameplay-pbt.spec.ts`「settleGameplay satisfies time-addition semigroup for passive income and unclamped decay」「settleGameplay rejects backwards clocks and NaN timestamps without mutating state」；`src/gameplay.test.ts`「preserves remainder carry across frequent polling intervals for passive income and sleep restore (#1478)」「applies the working decay variant while working and idle decay without a session」 | existing-test |
| GMP-03 | 集合/优先级合并 | `declaredModes` 输出 sleep 在首、其余按 modes 声明顺序；`isDeclaredMode`/`modeStateOf`/`modeRestoreOf` 对 work/sleep/自定义模式一致；`constructor`/`toString`/`__proto__` 等原型键永不命中 | `src/gameplay.ts:685-718` | 新增 `tests/invariants-gameplay.spec.ts`「operator sees gameplay mode helpers agree for every declared mode」 | new-pbt |
| GMP-04 | 概率/顺序 | `rollTouchBranch` 按累计概率返回分支并在剩余概率质量时返回 undefined；`rollWorkOutcome` 按 `< successProbability` 判成功；`drawLotteryTier` 按累计概率并以末档兜底；`touchZoneAt` 取首个 y0<=y<y1 的区间 | `src/gameplay.ts:811-840` | 既有 `src/gameplay.test.ts`「rolls touch branches by cumulative probability with no-op mass」「rolls work outcomes and draws lottery tiers with fallthrough」「locates the touch zone for a hit-box fraction」 | existing-test |
| GMP-C1 | 错误容忍/失败关闭 | `parseGameplayManifest` 只要通过 hooks.error 报告过任何错误就应返回 undefined（与 `fail` 路径及 parsePetManifest 包装一致） | `src/gameplay.ts:156-195,236-245,672` | 已修复；tests/counterexample-pbt.spec.ts「operator parsing arbitrary gameplay objects gets undefined whenever any error is reported」 | fixed |

### event-projection.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| EVP-01 | 状态清理/状态机 | turn/start 与 turn/end 清空 activeTools 与 testCalls；step/start 清空 activeTools 并重置 stepHadFailure；tool/result 从两个集合删除 callId 且 failed 使 stepHadFailure 保持为真；tool/result 的 phase 按剩余 activeTools 与 stepHadFailure 推导 | `src/event-projection.ts:64-125` | 新增 `tests/invariants-gameplay.spec.ts`「operator sees projected tool bookkeeping clean up at turn boundaries and step resets」 | new-pbt |
| EVP-02 | 枚举/状态机 | 7 个 turn/end reason 映射到固定 phase（completed→done、blocked→waiting、aborted/unknown→idle、其余→failed）；isActivityPhase 只接受 7 个 phase；assistant stream 仅非空 reasoning/text delta 产出 thinking/review，其余帧与空 delta 返回 undefined | `src/event-projection.ts:52-145,155-174` | 新增 `tests/invariants-gameplay.spec.ts`「operator sees terminal reasons, activity phase checks and stream frames map exhaustively」 | exhaustive |
| EVP-C1 | 状态清理 | step/start 应清除上一 step 遗留的 testCalls 待决集合（与 activeTools/stepHadFailure 同步） | `src/event-projection.ts:69-71` | 已修复；tests/counterexample-pbt.spec.ts「operator starting a new step drops stale test call ids from the previous step」 | fixed |

### manifest-v2.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| MAN-01 | 路径围栏/幂等 | `safeManifestPath` 拒绝绝对路径、反斜杠、URL scheme、空/./.. 段与非法字符；接受的输出无首尾斜杠、无空段、每段匹配 [A-Za-z0-9._-]+ 且对输出再次调用保持幂等 | `src/manifest-v2.ts:138-146` | 新增 `tests/invariants-assets.spec.ts`「author normalizing arbitrary manifest paths gets either undefined or an idempotent safe relative path」（候选路径小域穷举） | exhaustive |
| MAN-02 | 失败关闭/结构约束 | `parsePetManifest` 失败时必带 error 诊断；v2 成功结果必满足 version=2、id 为 <=64 的 kebab、displayName/license 非空、renderer 与唯一对应 block 一致、frames2d tracks/frames/frameMs/phases/skins 上限与引用闭合、live2d model/motions/scale 约束；sequences 仅 7 个 phase 且每项至少 5 个字符串 | `src/manifest-v2.ts:541-630,110-119,356-502` | 新增 `tests/invariants-assets.spec.ts`「author parsing arbitrary v2 manifest mutations never gets a manifest that breaks the v2 structural contract」 | new-pbt |
| MAN-03 | 默认值/兼容读取 | 无 petManifestVersion 的 v1 清单迁移为 sprite2d、migrated='v1-compat'、缺省 spritesheetPath='spritesheet.webp'、spriteVersionNumber=2 映射 atlasRows=11，保留几何/tracks/sequences/remarks；非法 id 或路径拒载 | `src/manifest-v2.ts:504-539,615-629` | 既有 `src/manifest-v2.test.ts`「maps a bare Codex manifest onto a sprite2d v2 shape with a migration hint」「preserves v1 geometry, tracks, sequences and remarks verbatim」「rejects a v1 manifest with an unsafe spritesheetPath」「rejects a v1 manifest without a usable id」 | existing-test |
| MAN-C1 | 集合/内容校验 | `parseSequences` 应拒绝并警告非 PetAnimation 的动画名（与 registry.normalizeSequences 及 PetAnimation[] 类型契约一致） | `src/manifest-v2.ts:184-205` | 已修复；tests/counterexample-pbt.spec.ts「operator parsing arbitrary sequence animation arrays keeps only all-known animations」 | fixed |

### registry.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| REG-01 | 几何/轨道规范化 | `resolvePetManifest` 仅接受 kebab id 与安全相对 spritesheetPath；columns 夹入 [1,32]、cell 边长夹入 [1,2048]（整数或默认）；9 个动画轨道齐全，frames 为 0..n-1、durations 同长且均为有限正数、1<=n<=columns、loop 布尔、fallback 合法；sequences 校验 phase、长度>=5 与动画名；remarks 归一化 | `src/registry.ts:209-273,275-346` | 新增 `tests/invariants-assets.spec.ts`「author resolving arbitrary legacy manifests gets either undefined or consistent geometry and track tables」；既有 `src/registry.test.ts`「resolves a bare Codex manifest onto the hatch-pet contract defaults」「drops invalid or undersized per-scene animation sequences」「cycles short override durations up to the row frame count」「rejects unsafe ids and spritesheet paths with warnings」 | new-pbt |
| REG-02 | 优先级合并/扫描围栏 | 注册表来源优先级 built-in < petsDir < dshPetsDir < extra（后者覆盖前者并告警）；built-in 重复 id 首个生效；defaultEntry 优先内置 DEFAULT_PET_ID，否则首个内置；跳过隐藏名与 `<id>.install-<b32>-<b32>` 残留；pet.json/voice.json/decoration.json 超 64KiB、live2d model3 超 32MiB 或非普通文件均跳过并告警 | `src/registry.ts:622-678,700-741,831-906` | 既有 `src/registry.test.ts`「scans built-in assets, the custom pets dir, and composed extras with precedence」「defaults to the built-in pet even when custom pets sort first」「ships every built-in pet while keeping the original whale as default」「skips an oversized pet.json with a warning instead of reading it」「skips a non-regular pet.json with a warning」「lets a user decoration override the built-in by id」；`tests/bugfix-pbt-registry-staging.spec.ts`「operator keeps the finished pet when an arbitrary staging suffix carries its id」 | existing-test |
| REG-C1 | 排序/确定性 | frames2d 目录扫描的帧序列按尾部数字序号升序，且结果不依赖 readdir 返回顺序（比较器须构成严格弱序） | `src/registry.ts:492-503` | 已修复；tests/counterexample-pbt.spec.ts「operator scanning a mixed numeric and named frame directory gets a deterministic total order」 | fixed |
| REG-C2 | 缓存一致性 | built-in 资产缓存指纹应覆盖扫描读取的全部输入（含 frames 目录/model3/spritesheet 等），资产树变化后再次 loadPetRegistry 应反映新内容 | `src/registry.ts:847-919` | 已修复；tests/counterexample-pbt.spec.ts「operator adding a frame file after a built-in frames2d scan sees it on the next load」、tests/counterexample-pbt.spec.ts「operator editing a built-in live2d model closure sees the new references on the next load」 | fixed |
| REG-05 | 资源上限 | `BUILTIN_ASSETS_CACHE` 最多保留 64 条（写入前达到 64 先 clear），缓存键包含 assetPrefix 与 assetsDir，用户 petsDir/dshPetsDir 从不走该缓存 | `src/registry.ts:841,886-913,915-977` | 静态审计：写入路径仅在 `BUILTIN_ASSETS_CACHE.size >= 64` 时 `clear()` 后写入（registry.ts:909-911），条目数上界 64；cacheKey 以 assetPrefix+`\0`+assetsDir 拼接（:885），不可能跨前缀/目录复用；`loadPetRegistry` 对 petsDir 与 dshPetsDir 直接调用 scanPetDir/scanDecorationDir（:931-965），不经过 loadBuiltinAssets。缓存为模块私有 Map，未自动化证明 | static-audit |

### decoration.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| DEC-01 | 结构钳位/失败关闭 | `parseDecorationManifest` 失败时必带 error；成功 manifest 的 version=1、kebab id<=64、license 1..128、entry 为安全相对 PNG/WebP、cell 边长 [1,256]、columns [1,16]、durations 长度=columns 且每项 [1,2000] 整数、loop 布尔、displayName 非空<=64、phases 仅 7 个活动 phase 且 hide 或 from<=to<columns | `src/decoration.ts:50-81,83-188` | 新增 `tests/invariants-assets.spec.ts`「author parsing arbitrary decoration descriptors gets either rejection or a bounded manifest」；既有 `src/decoration.test.ts`「rejects non-object roots, wrong versions and unknown top-level fields」「rejects out-of-range geometry and missing license/id」 | new-pbt |
| DEC-02 | 警告丢弃/默认值 | 未知 phase 或越界/反向段被警告丢弃；无任何可见 phase 时仅警告仍 ok；durations 长度不等于 columns 或类型错误时回退常量 frameMs；loop 非布尔回退 true | `src/decoration.ts:64-81,104-175` | 既有 `src/decoration.test.ts`「drops unknown phase keys and out-of-range segments with warnings」「warns when no phase shows the ornament」「falls back to the constant frameMs when durations has the wrong length」「warns and defaults to looping when loop is not a boolean」 | existing-test |
| DEC-C1 | 长度校验/资源上限 | durations 必须按原始数组长度严格等于 columns 且每项合法；不得先 filter 掉非法项再比长度导致错长数组静默通过并移位 | `src/decoration.ts:140-149` | 已修复；tests/counterexample-pbt.spec.ts「operator parsing arbitrary decoration durations accepts only an exact-length all-valid array」 | fixed |

### model3.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| MOD-01 | 集合/路径围栏 | `collectModel3References` 对任意输入不抛错，返回去重且排序的 references，每个引用都通过 safeManifestPath 且等于其规范化形式，错误收集为字符串；`model3MotionGroups`/`model3HitAreas` 返回排序字符串数组 | `src/model3.ts:4-72` | 新增 `tests/invariants-assets.spec.ts`「author collecting arbitrary model3 references gets a sorted unique safe closure or explicit errors」 | new-pbt |
| MOD-02 | 解析/错误容忍 | malformed 根、缺失 FileReferences、非数组 Motions 组报错；不安全引用拒绝并记入 errors；可选家族缺失容忍 | `src/model3.ts:4-53` | 既有 `src/model3.test.ts`「collects the complete reference closure of the eight Cubism file families」「rejects unsafe references instead of collecting them」「tolerates missing optional families」「reports malformed model3 roots」 | existing-test |
| MOD-C1 | 容器类型/错误容忍 | FileReferences 与 Motions 容器必须是普通对象（数组不应被当作空闭包或按下标分组）；非数组 Textures 应报错而非静默忽略 | `src/model3.ts:9-12,24-26,38-51` | 已修复；tests/counterexample-pbt.spec.ts「operator collecting references from arbitrary array FileReferences gets an error instead of an empty closure」、tests/counterexample-pbt.spec.ts「operator collecting references from malformed Textures or Motions containers gets errors」 | fixed |

### image-dimensions.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| IMG-01 | 解析-生成往返/容错 | 对任意 PNG/WebP 头字节按格式解码得到对应宽高（PNG uint32BE、VP8X 24-bit+1、VP8L 14-bit+1、VP8 14-bit 掩码）；对任意随机字节不抛错，defined 时宽高为非负整数 | `src/image-dimensions.ts:9-49` | 新增 `tests/invariants-assets.spec.ts`「author probing arbitrary image headers decodes only matching dimensions」 | new-pbt |
| IMG-02 | 解析/容错 | PNG/VP8X/VP8L/VP8 固定夹具正确解码；非图片字节、截断头与 RIFF 非 WEBP 返回 undefined | `src/image-dimensions.ts:9-49` | 既有 `src/image-dimensions.test.ts`「reads a PNG header」「reads an extended WebP header (VP8X)」「reads a lossless WebP header (VP8L)」「reads a lossy WebP header (VP8 )」「returns undefined for non-image bytes and truncated headers」「returns undefined for a RIFF buffer that is not WebP」 | existing-test |

### voice-pack.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| VP-01 | 资源上限/集合 | `normalizeVoicePack` 输出只含允许键：status/tools 池 1..64 行、whispers 分类/结果池 0..64 行（空数组为静音）、每行 1..160 字符；panel labels 1..40、stats 1..80、actions 去重且按 PANEL_ACTIONS 规范序、ranks 1..16 且首项 min=0 严格递增名字 1..24；remarks 1..64 行每行<=120；ranks 映射值 1..80 且 trim | `src/voice-pack.ts:61-403` | 新增 `tests/invariants-assets.spec.ts`「author normalizing arbitrary voice packs gets only bounded and allow-listed content」；既有 `src/voice-pack.test.ts`「caps pool length and truncates long lines」「keeps an explicit empty array (mute semantics) but not absent」 | new-pbt |
| VP-02 | 优先级合并 | `mergeVoicePacks` 对 status/tools/panel.labels/panel.stats/remarks/ranks 逐键合并（后者覆盖，缺省保留前者），对 toolRemaining/panel.actions/panel.ranks 整体替换后者；undefined 层中性；全空返回 undefined | `src/voice-pack.ts:405-456` | 新增 `tests/invariants-assets.spec.ts`「author merging voice pack layers follows per-key precedence except whole-replaced slots」；既有 `src/voice-pack.test.ts`「merges per-key with later layers winning」「replaces the whole rank ladder from a later layer while other panel slots merge」「returns undefined when every layer is empty」 | new-pbt |
| VP-03 | 结构校验/全有或全无 | `normalizeRankLadder` 对结构违规整体丢弃（非数组、0 或 >16 条、首项 min!=0、非严格递增、非安全整数、名字空或超 24、nameEn 非字符串或超长）；合法阶梯 trim 后原样返回 | `src/voice-pack.ts:150-212` | 既有 `src/voice-pack.test.ts`「accepts an ascending ladder starting at 0 and trims names」「drops the whole ladder on a structural violation」「caps the ladder at sixteen entries」「drops an invalid ladder but keeps the rest of the panel」 | existing-test |
| VP-C1 | 优先级合并 | whispers 应按 README 声明逐键合并：后续层只声明部分 categories/results 子键时，未声明的子键应回落上一层而非丢失 | `src/voice-pack.ts:425-427, README.zh.md:140` | 已修复；tests/counterexample-pbt.spec.ts「operator merging voice packs keeps every whisper category and result key with later layers winning」 | fixed |
| VP-C2 | 占位符/截断 | panel.stats 行经 normalizeLine 校验后再 slice 到 80，不得切出未闭合的 `{`；截断后应保持占位符完整或丢弃尾部 | `src/voice-pack.ts:61-80,255-256` | 已修复；tests/counterexample-pbt.spec.ts「operator normalizing long panel stats and labels never leaves an unterminated placeholder」 | fixed |

### chatter.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| CH-01 | 集合/总函数 | `toolCategory` 对任意字符串总返回 TOOL_CATEGORIES 之一且大小写不敏感；`whisperCategoryOf` 对每个工具族映射到 WHISPER_CATEGORIES；内置 status/tools/toolRemaining/whisper 池全部非空且占位符只出现各自白名单（tool/hint、n）；固定映射与枚举一致 | `src/chatter.ts:171-199,400-452,535-641` | 新增 `tests/invariants-assets.spec.ts`「operator classifying arbitrary tool names gets a declared category and well-formed builtin pools」；既有 `src/chatter.test.ts`「maps the common tool vocabulary onto copy families」 | new-pbt |
| CH-02 | 解析/资源上限 | `toolArgHint` 对任意工具名与参数文本不抛错，返回 undefined 或 1..28 字符、已 trim、无换行与连续空格的紧凑字符串（文件类取 basename） | `src/chatter.ts:364-398` | 新增 `tests/invariants-assets.spec.ts`「operator hinting arbitrary tool arguments gets undefined or a compact non-empty hint」；既有 `src/chatter.test.ts`「caps long hints so the bubble stays compact」「stays hintless for unparseable or shapeless arguments」 | new-pbt |
| CH-03 | 状态机/资源上限 | `WhisperEngine` feed/result 共享 lastWhisperAt，冷却分别为 9000/5000ms；冷却中或静音池返回 undefined 时不推进时钟与游标；每个类别/结果游标独立按池长轮转 | `src/chatter.ts:662-712` | 新增 `tests/invariants-assets.spec.ts`「operator sees whisper cooldown and rotation match a reference model」；既有 `src/chatter.test.ts`「paces category and outcome whispers against one shared clock」「stays quiet on an explicitly muted category」「mutes an outcome with an explicit empty pool」 | new-pbt |
| CH-04 | 缓存/轮转 | `StatusVoice` 同一 scene 在 rotateMs 内返回同一行、超过后轮转；换 scene 立即换行；提供者交换后下次取用生效；tool/toolRemaining 对占位符做全量替换 | `src/chatter.ts:400-452` | 既有 `src/chatter.test.ts`「keeps the line stable while a scene repeats within the rotation window」「advances the line once the scene persists past the rotation cadence」「rotates round-robin when a scene is revisited after another scene」「interpolates every occurrence of a repeated placeholder」「follows a provider swap on the next draw without rebuilding the engine」 | existing-test |
| CH-C1 | 判定/误报 | `looksLikeTestTool` 在参数可解析为对象时只应依据 command/code 判定，不应因 grep.pattern、read.file_path、web_search.query 等非命令字段中的关键词误报为测试调用 | `src/chatter.ts:514-532` | 已修复；tests/counterexample-pbt.spec.ts「operator searching for a test command in grep patterns is not classified as running tests」 | fixed |

### routes.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| ROUTE-01 | 权限围栏/优先级 | 所有 pet 路由 `auth='anonymous'` 且 handler 在方法/路径/请求体处理前先执行访问围栏：非 loopback 请求一律 403 forbidden: loopback-only | `src/routes.ts:147-196,537-626` | 新增 `tests/invariants-host.spec.ts`「operator hitting any pet route off loopback gets 403 before method or body is inspected」；既有 `tests/routes.spec.ts`「fences LAN clients out of the API and asset routes」「marks every pet route anonymous so the plugin enforces its own access fence」 | exhaustive |
| ROUTE-02 | 方法/缓存/资源上限/路径围栏 | exact 路由错误方法 405 且 JSON 体为 method-not-allowed；静态前缀路由非 GET/HEAD 空体 405；HEAD 无 body 且带正确 content-length/etag；ETag 匹配 304、替换文件后缓存与 ETag 失效、symlink 逃逸 403、超 cap 413、目录 404、traversal 不返回 200；请求体 >64KiB 销毁连接或 400 语义与既有契约一致 | `src/routes.ts:205-249,251-365,368-466,468-569` | 既有 `tests/routes.spec.ts`「answers HEAD on assets and 404s unknown pets and undeclared files」「revalidates assets with the ETag instead of re-downloading the body」「destroys the connection on an over-limit body instead of answering JSON」；`tests/asset-security.spec.ts`「refuses an atlas symlink escaping the pet directory」「answers 413 once a served file exceeds its class cap」「keeps traversal requests outside the declared files at 404」；`tests/static-cache.spec.ts`「operator repeating an asset request gets the same bytes and etag and a conditional 304」「operator replacing a user pet asset reads the new bytes instead of a stale entry」「operator swapping a cached asset for an outside symlink gets 403 instead of cached bytes」「operator asking HEAD for a cached asset gets metadata without a body」；`tests/bugfix-pbt-routes.spec.ts`「operator requesting a declared static path that is a directory gets 404 for GET and HEAD」「operator issuing HEAD on an arbitrary declared image gets a bodyless response within the size cap」「operator using a non-read method on a static route gets 405 without a body」「operator requesting a traversal path or an escaping symlink never receives 200」 | existing-test |
| ROUTE-03 | 资源上限/LRU | 静态文件缓存：单条 >16MiB 不缓存；put 先移除同 key 旧值再累加；总字节 >64MiB 或条目 >512 时按 Map 插入序淘汰最旧（get 重新插入刷新 LRU），bytes 会计恒等于现存条目 byteLength 之和 | `src/routes.ts:79-130,347-446` | 静态审计：`createStaticFileCache.put` 对 `entry.body.byteLength > STATIC_CACHE_MAX_ENTRY_BYTES` 直接返回（:119），drop 仅删除存在项并扣减（:103-108），get 删除并重插（:110-116），put 后 while 循环以 bytes > 64MiB 或 entries.size > 512 淘汰首键（:123-127），故条目数<=512 且 bytes<=64MiB（单条超限不入缓存）。缓存闭包私有，端到端行为由 `tests/static-cache.spec.ts` 覆盖，未单独自动化内部计数 | static-audit |
| ROUTE-C1 | 资源上限/一致性 | manifest 类响应（含磁盘缺失时由 petEntryView 合成的 pet.json）都应受 assetCaps.manifest 约束，超过时返回 413 而非 200 | `src/routes.ts:310-323` | 已修复；tests/counterexample-pbt.spec.ts「operator requesting a synthesized pet manifest larger than the manifest cap gets 413」 | fixed |

### http.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| HTTP-01 | 解析/资源上限 | `readBoundedJson` 在累计字节 <=maxBytes 时解析 JSON，>maxBytes 时抛 body too large；`readJsonBody` 在空体、坏 JSON、超限（并 destroy req）或 objectOnly 且非普通对象时返回 null，否则返回解析值；跨 chunk 边界同样按累计字节判断 | `src/http.ts:36-86` | 新增 `tests/invariants-host.spec.ts`「operator reading bounded JSON bodies gets parsed values, null on lenient failures and refusal past the cap」（9 载荷 × 6 cap × 2 切分穷举） | exhaustive |
| HTTP-02 | 类型收窄/默认值 | `asJsonObject` 仅放行非 null 非数组对象；`writeJson` 默认 content-type 与 referrer-policy 可被调用方头覆盖并写入 JSON 文本；`withIdentityEncoding` 强制 accept-encoding=identity、保留调用方其余头与 init 字段且不修改调用方 Headers 对象 | `src/http.ts:84-127` | 新增 `tests/invariants-host.spec.ts`「operator using the shared JSON helpers gets narrow objects, default headers and forced identity encoding」 | exhaustive |

### access.ts / loopback.ts / pair-access.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| ACC-01 | 权限围栏/优先级 | `isPetAllowed` 委托 `isPairedOrLoopbackAllowed`：loopback 直接通过且短路所有 ctx 访问；否则依次尝试 official connection.admit（需返回非空 admission、rejection===undefined 且 peer!==undefined，异常视为未准入）与 pairing.isPairedDevice === true；ctx.get 存在时不读取 property 回退；property getter 抛错视为未配对 | `src/access.ts:5-7, src/pair-access.ts:45-95` | 新增 `tests/invariants-host.spec.ts`「operator admitted through pair access only by loopback, a complete connection admission or a boolean true pairing」（15 种 ctx 组合穷举）；既有 `tests/access.spec.ts`「allows loopback without a pairing service」「refuses instead of throwing when the property lookup throws (un-injected cordis service)」「never reads the throwing property when ctx.get already answered」「allows a remote client admitted by the official host connection service」 | exhaustive |
| LBP-01 | 集合/解析 | `isLoopbackAddress` 仅接受 ::1、::ffff:127/8、IPv4 127/8 且各段为 0..255 的十进制；`isLoopbackHostname` 仅接受 localhost、[::1] 与 IPv4 loopback；任一转发头（cf-connecting-ip/x-forwarded-for/forwarded/x-real-ip/true-client-ip）存在即视为 proxied（即使值为空串） | `src/loopback.ts:17-50` | 新增 `tests/invariants-host.spec.ts`「operator from any address or Host gets loopback admission only inside the RFC loopback fence」 | exhaustive |
| LBP-02 | 安全围栏/条件合取 | `isLoopbackRequest` 仅在 socket 地址为 loopback、无转发头、Host 非空且不含空白/@/斜杠/反斜杠/?/#、Host hostname 为 loopback、sec-fetch-site 非 cross-site、且 Origin 缺省或 host 与 Host 一致时为 true；任一条件违反即 false | `src/loopback.ts:52-71` | 新增 `tests/invariants-host.spec.ts`「operator sending an arbitrary loopback request passes only when every fence clause holds」；既有 `tests/bugfix-pbt-host-guards.spec.ts`「operator whose loopback request carries any forwarding header is refused as proxied」「operator sending a malformed or empty Host header is refused even from a loopback socket」 | new-pbt |

### panel-actions.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| PAN-01 | 解析/资源上限 | `normalizePanelAction` 要求 id trim 后匹配 `^[a-z0-9][a-z0-9._-]{0,63}$`，label trim 非空并截断到 24，title trim 非空截断到 80，order 仅有限数否则 0；忽略未知字段，非对象/空标签返回 undefined | `src/panel-actions.ts:36-58` | 既有 `src/panel-actions.test.ts`「accepts a registration with the documented shape」「rejects an id a click could not be dispatched back on」「rejects a registration with no label and truncates an over-long one」「ignores unknown fields and a non-numeric order」 | existing-test |
| PAN-02 | 资源上限/幂等 | `PanelActionRegistry` 最多 8 个不同 id（同 id 可原地替换）；非法注册抛错；disposer 仅移除自己那次注册（已被替换则 no-op）；views 按 order 升序、id tie-break；select 未知名返回 false，处理函数抛错向上传播 | `src/panel-actions.ts:60-95` | 既有 `src/panel-actions.test.ts`「lets a later registration of the same id replace the earlier one」「keeps the replacing registration when the superseded one disposes」「renders the registered block in order, ties on id」「refuses a malformed registration where it was written」「bounds the row so plugins cannot grow it without limit」「propagates a failing callback so the caller can report it」 | existing-test |
| PAN-03 | 资源上限/排序 | 随机 register/dispose/clear 序列下：views 长度恒等于实际注册表且 <=8，内容与按 (order,id.localeCompare) 排序的模型一致，旧 disposer 不会移除后续替换的注册 | `src/panel-actions.ts:63-95` | 新增 `tests/invariants-host.spec.ts`「plugin registering arbitrary panel actions keeps ids unique, capacity and sorted views」 | new-pbt |

### mount-once.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| MNT-01 | 幂等/资源上限 | 同一 packageName 任意时刻最多一个存活挂载；持有者 dispose 后释放名字并按 FIFO 依次（每个移交推迟一个 microtask）重放等待者，重放再次进入守卫；等待期间 dispose 的 fiber 从队列移除且永不执行；已启动 fiber 不会在自身 dispose 之后才启动 | `src/mount-once.ts:100-142` | 新增 `tests/invariants-host.spec.ts`「plugin mounting the same package from several fibers keeps one live copy and replays queued mounts」（3 fiber 全 90 种合法 m/d 序列穷举）；既有 `tests/bugfix-pbt-host-guards.spec.ts`「operator reloading a package replays every live refused mount after the holder disposes」 | exhaustive |
| MNT-02 | 跨版本契约/容错 | globalThis[Symbol.for('dsh-web.mounted-plugins')] 为任意外来值（Map/普通对象/字符串/数字/null）时仍被规整为 Set 并正常挂载/释放；等待队列使用独立 additive symbol | `src/mount-once.ts:48-89` | 新增 `tests/invariants-host.spec.ts`「plugin mounting against a foreign shared registry shape keeps working」（5 种外来值穷举）；既有 `tests/bugfix-pbt-host-guards.spec.ts`「operator on a mixed-version install keeps mounting when the shared registry holds a foreign value」 | exhaustive |

### dsh-home.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| HOME-01 | 默认值/路径解析 | `resolveDshHome` 在 DSH_HOME 未设或仅空白时回落 join(home,'.dsh')；否则 trim 后展开 `~`/`~/`/`~\`，绝对路径直接返回，相对路径 join 到 process.cwd()；`expandHome` 对 `~`、`~/x`、`~\x` 展开，其余原样 | `src/dsh-home.ts:13-37` | 新增 `tests/invariants-host.spec.ts`「operator resolving DSH_HOME gets the env override expanded and an absolute fallback」（9 组 env + 6 组 expandHome 穷举）；既有 `src/dsh-home.test.ts` 4 条 | exhaustive |

### service.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| SVC-01 | 数值钳位/持久化 | 有限显示 patch 经 `setConfig` 后 size 为 [32,1024] 整数、right/bottom 为 [0,10000] 整数、bubbleScale 为 [0.5,2]，未提及字段保持原值，visible 仅在 patch 提供时改变，且落盘结果与 service.display() 一致 | `src/service.ts:629-638` | 新增 `tests/invariants-host.spec.ts`「operator applying arbitrary finite display patches keeps the display inside its bounds」 | new-pbt |
| SVC-02 | 边界/字符串规范化 | `setName` 先 trim：空或纯空白返回 name-empty；trim 后长度 >20 返回 name-too-long；1..20 字符成功并持久化到当前宠物的 names，view 的 name 回应该值；拒绝时不改已存名字 | `src/service.ts:641-648,750-752` | 新增 `tests/invariants-host.spec.ts`「operator renaming with arbitrary text gets trimmed acceptance only for 1..20 characters」（0..25 长度 × 带/不带空白穷举）；既有 `tests/service-enabled.spec.ts`「rejects whitespace-only renames without persisting them」「switches pets and keeps an independent name per pet」 | exhaustive |
| SVC-03 | 状态上限/优先级 | 公告表最多 MAX_ANNOUNCEMENTS=4，过期先清理、同 source 原地替换、满时移除 at 最旧者；view 的 announcement 取 at 最新（并列取先入）；sessionActivity <=12 且 view 过滤 subagent 与空 bubble、按最近排序并优先当前会话；插件总开关关闭时 view.display.visible 为 false 但不改写持久化的 visible 意图；切换宠物保持 voice 层 remarks/rankLadder | `src/service.ts:266-291,343-357,442-458,693-759` | 既有 `tests/announce-service.spec.ts`「bounds the stack and yields the slot of the publisher silent longest」「keeps the singular field pointing at the freshest entry for older browser halves」「updates a publisher in place instead of reordering the stack」；`tests/service-enabled.spec.ts`「caps simultaneous session bubbles at MAX_SESSION_BUBBLES, dropping the oldest」「keeps subagent sessions out of the bubble stack while they still drive the display」；`tests/pet-visibility-authority.spec.ts`「operator turning the plugin off hides the pet without rewriting its own intent」；`src/service.test.ts`「user keeps the voice-pack remarks after the settings surface applies a section」 | existing-test |
| SVC-C1 | 非有限数/边界 | `setConfig` 与 `applySettingsSection` 的数值钳位应拒绝或回落非有限输入（NaN 经 Math.min/max 传播为 NaN），不得把 display 写成 NaN | `src/service.ts:629-636,650-665` | 已修复；tests/counterexample-pbt.spec.ts「operator configuring display values with non-finite numbers keeps every clamped field finite」 | fixed |

### client/sequences.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| SEQ-01 | 解析/周期 | 给定非空 sequence 与各动画轨道，frameAt(elapsed) 的 animation 必在 sequence 中、frameIndex 在轨道帧范围内；remainingAt 恒为 >=1 有限数；elapsed<0 等价于 0；elapsed>=0 时以总时长周期重复；与 sequenceFrameAt 一致 | `src/client/sequences.ts:22-53` | 新增 `tests/invariants-client.spec.ts`「operator sampling a sequence timeline gets only declared animations and positive remaining time」；既有 `src/client/sequences.test.ts` 固定用例 | new-pbt |

### client/spritesheet.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| SPR-01 | 数值钳位/资源上限 | `scaledCellSize` 输出为 max(1, round(cell*scale)) 的整数；`framePosition` 返回 -col*sw/-row*sh 的整数；`trimTrack` 对非空轨道与 durations 输出 n=max(1,min(frameCount,frames.length,durations.length)) 前缀并保留 loop/fallback | `src/client/spritesheet.ts:11-31` | 新增 `tests/invariants-client.spec.ts`「operator scaling sprite cells and trimming tracks gets integer non-empty tables within bounds」；既有 `src/client/spritesheet.test.ts」9 条 | new-pbt |

### client/phase-stream.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| PH-01 | 状态机/订阅语义 | `push(phase)` 仅在与当前值不同时更新并通知；每次 dispatch 使用订阅者快照（派发中新订阅不收到当前事件、派发中退订仍收到当前事件），之后以最新订阅集合生效；取消订阅幂等 | `src/client/phase-stream.ts:10-25` | 新增 `tests/invariants-client.spec.ts`「operator using the phase stream sees only real changes and snapshot dispatch」；既有 `src/client/phase-stream.test.ts`「dispatches on change only and supports unsubscribe」 | new-pbt |

### client/work-tick-gate.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| WTG-01 | 数值钳位/节流 | `workTickWindowMs` 对 undefined/NaN/±Infinity 回落 DEFAULT_WORK_TICK_MS=10000，其余夹入 [1000,60000]；在普通时钟下 gate 仅当 now-lastAdjudicatedAt>=window 时放行并记录本次时间，reset 后下一次放行 | `src/client/work-tick-gate.ts:7-29` | 新增 `tests/invariants-client.spec.ts`「operator gating work ticks sees the window clamp and cooldown acceptance」；既有 `src/client/work-tick-gate.test.ts`「clamps to the manifest bounds and defaults when absent」「admits one adjudication per configured window」「arms immediately after a reset (work mode entry)」 | new-pbt |
| WTG-C1 | 边界/哨兵值 | reset 与首次创建后应立即放行下一次 allow（与既有测试标题 arms immediately after a reset 一致），不得因哨兵 lastAdjudicatedAt=0 在注入时钟 now < window 时拒绝 | `src/client/work-tick-gate.ts:17-28` | 已修复；tests/counterexample-pbt.spec.ts「operator resetting the work tick gate allows the next tick on any finite clock epoch」 | fixed |

### client/settings-form.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| SET-01 | 解析-格式化往返 | numberField 对空串/空白返回 clear，非有限数、非整数（integer 时）或低于 min 返回 undefined，其余 set Number；合法值 format 后再次 parse 往返一致；textField trim 后空为 clear 否则 set；booleanField 仅接受 true/false；choiceField 精确匹配成员（不 trim） | `src/client/settings-form.ts:66-125` | 新增 `tests/invariants-client.spec.ts`「operator editing arbitrary settings fields gets a parse result that round-trips through format」（数值约束 × 14 输入穷举 + 其余字段表） | exhaustive |
| SET-02 | 状态机/解析 | CardForm：shell().invalid 仅在存在无效暂存编辑时为 true，dirty 仅在有计划写入时为 true；save 仅提交有效编辑并把落库字段清出暂存，无效编辑保留；mutate 拒绝时保留未落库的普通字段暂存并置 failed | `src/client/settings-form.ts:161-189,219-274` | 新增 `tests/invariants-client.spec.ts`「plugin staging arbitrary settings edits saves only valid fields and keeps invalid ones staged」 | exhaustive |
| SET-03 | 串行化/幂等 | `requestSave` 在 saving 期间仅置 saveQueued 一次，不并发调用 mutate；首个 save 结束后恰好再执行一次跟进 save，峰值并发恒为 1，最终暂存清空且 failed=false | `src/client/settings-form.ts:208-248` | 新增 `tests/invariants-client.spec.ts`「plugin serializing rapid settings saves never overlaps mutations and queues one follow-up」 | exhaustive |

### client/pet-store.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| STORE-01 | 幂等/状态机 | `setSnapshot` 仅在 state==='ready'、error===null 且 JSON.stringify 相等时不发布并保持旧引用；错误态或 loading 态收到相同载荷仍发布并清错；`setGameplayView` 在 snapshot===null 时 no-op，非空时生成新 snapshot 保留其它字段且不改 state/error；feedback 独立更新 | `src/client/pet-store.ts:30-67` | 新增 `tests/invariants-client.spec.ts`「operator reading the pet store skips identical polls and never resurrects a null snapshot」（3 变体 × 全流程穷举）；既有 `src/client/pet-store.test.ts` 3 条 | exhaustive |

### client/renderers/frames2d.ts

| ID | 类别 | 不变量 | 源位置 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| F2D-01 | 失败关闭/结构约束 | `validateConfig` 对非对象/缺 tracks 或 phases/空帧/空字符串帧/长度不等的 durations/非正 duration 抛错；通过校验的结果满足：tracks 非空、frames 非空且每项非空字符串、durations 等长且均 >0、loop 布尔、idle phase 指向存在的 track；skins 仅保留 label/idleTrack 有效且 idleTrack 存在并 loop 的项，clickActions track 存在且概率 (0,1]、gameplayTracks 指向存在 track | `src/client/renderers/frames2d.ts:46-112` | 新增 `tests/invariants-client.spec.ts`「operator validating arbitrary frames2d renderer configs gets fail-closed structural guarantees」；既有 `src/client/renderers/frames2d.test.ts`「validates the served config fail-closed」「drops skins whose idleTrack is missing or non-looping in validateConfig」 | new-pbt |
| F2D-02 | 资源上限/回收 | 解码并发窗口受 FRAME_POOL_LIMIT=8 限制；播放轨预取 look-ahead 12；循环轨从缓存复用不重解码；超 128MiB 保留预算时释放窗口外帧并在需求时重解码；dispose 幂等、释放全部 bitmap 并移除 DOM | `src/client/renderers/frames2d.ts:181-300,304-312,425-439` | 既有 `src/client/renderers/frames2d.test.ts`「bounds the decode window to the pool plus the look-ahead, not the whole track」「serves a looping track from the cache without re-decoding it」「releases frames outside the playing window and re-decodes them on demand」「reclaims earlier tracks so a long multi-track run stops growing」「sizes the backing store from decoded dimensions and releases bitmaps on dispose」「disposes idempotently and removes the image」 | existing-test |
| F2D-03 | 资源上限/优先级 | `enforceRetentionBudget` 回收时永不释放 pinned 正在绘制的帧与当前轨 [frameIndex, frameIndex+1+PREFETCH_AHEAD) 保护窗口；先释放非当前轨条目，再释放当前轨非保护条目；仅当保护窗口本身超 128MiB 时允许恰好一个窗口的 overshoot | `src/client/renderers/frames2d.ts:262-300` | 静态审计：protectedUrls 由 pinned 与 look-ahead 窗口组成，释放循环对 `protectedUrls.has(url)` 直接 continue（:281-289）；外层 for 先 foreignOnly=true 跳过 playing 轨道（:290-295）再处理当前轨；循环在 retainedBytes<=MAX_RETAINED_BYTES 时提前退出。当前测试只断言残留数 <=13 与 close 次数，未逐 URL 断言保护集合 | static-audit |
| F2D-C1 | 数值钳位/失败关闭 | `validateConfig` 应拒绝非有限 duration（Infinity 经 JSON 1e400 可产生；setTimeout(Infinity) 会溢出为 1ms 造成高速轮转），仅接受有限正数 | `src/client/renderers/frames2d.ts:52-57` | 已修复；tests/counterexample-pbt.spec.ts「operator validating arbitrary frames2d durations rejects non-finite and over-range values」 | fixed |

## 反例

以下 21 条均在审计快照 `c6e6f20` 用 node 或 vitest 实跑复现，已在提交 021b67b 修复；复现代码片段保留为最小触发输入，回归测试见 `tests/counterexample-pbt.spec.ts`。

### TRT-C1：`settleTreatGrants` 对非法配置产出 NaN/Infinity/负库存
- 对应不变量：`TRT-C1`
- 位置：`src/treats.ts:29-31`（`cap`）、`src/treats.ts:39-58`（除法与锚更新）
- 最小复现：

```ts
import { emptyTreatLedger, settleTreatGrants, defaultTreatConfig } from './src/treats.ts'
const base = { ...emptyTreatLedger(), lastTreatGrantAt: 1000 }
settleTreatGrants(base, 60, 1000 + 10 * 60_000, { ...defaultTreatConfig, turnsPerTreat: 0 })
settleTreatGrants(base, 60, 1000 + 10 * 60_000, { ...defaultTreatConfig, turnsPerTreat: Number.NaN })
settleTreatGrants(base, 60, 1000 + 10 * 60_000, { ...defaultTreatConfig, timeTreatMs: 0 })
settleTreatGrants(base, 60, 1000 + 10 * 60_000, { ...defaultTreatConfig, maxTreats: -5 })
settleTreatGrants(base, 60, 1000 + 10 * 60_000, { ...defaultTreatConfig, maxTreats: Number.NaN })
```

- 实跑输出：`turnsPerTreat:0` → gained Infinity、treats 20、turnsAtLastTreatGrant NaN；`turnsPerTreat:NaN` → gained NaN、treats NaN；`timeTreatMs:0` → gained Infinity、lastTreatGrantAt NaN；`maxTreats:-5` → treats -5；`maxTreats:NaN` → treats NaN。
- 期望：非法配置被拒绝或回落默认值；任何配置下 gained 有限非负且库存有限并落在 [0, maxTreats]。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator settling treats keeps every ledger field finite and bounded for arbitrary configs and inputs」）。

### TRT-C2：`consumeTreat` 对小数库存消费出负数，`loadPetPersist` 保留小数库存
- 对应不变量：`TRT-C2`
- 位置：`src/treats.ts:64-69`、`src/persist.ts:170`
- 最小复现：

```ts
import { consumeTreat } from './src/treats.ts'
consumeTreat({ treats: 0.5, lastTreatGrantAt: 0, turnsAtLastTreatGrant: 0 })
// 以及 pet.json: {"treats":{"treats":0.5}} 经 loadPetPersist 后仍为 0.5
```

- 实跑输出：`{"ok":true,"ledger":{"treats":-0.5,"lastTreatGrantAt":0,"turnsAtLastTreatGrant":0}}`；load 后 `treats.treats = 0.5`。
- 期望：treats 为整数库存；库存小于 1 时拒绝消费（`ok:false`）或加载时向下取整，绝不出现负库存。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator consuming an arbitrary treat stock never yields a negative or non-finite balance」、tests/counterexample-pbt.spec.ts「operator loading a persisted file with array maps ignores them instead of importing numeric keys」）。

### RMK-C1：`RemarkPicker.pickAt` 对非有限计数返回 undefined，`Ledger.interact` 的 reaction 变成 undefined
- 对应不变量：`RMK-C1`
- 位置：`src/remarks.ts:176-179`、`src/ledger.ts:206-213`
- 最小复现：

```ts
import { RemarkPicker } from './src/remarks.ts'
import { PetLedger } from './src/ledger.ts'
import { emptyPersist } from './src/persist.ts'
new RemarkPicker().pickAt('pet', Number.NaN)
const p = emptyPersist(); p.affinity.pets = Number.NaN
new PetLedger(p).interact('pet', 1000).reaction
```

- 实跑输出：`pickAt NaN: undefined`、`pickAt Infinity: undefined`；`reaction type: undefined`（类型声明为 string）。
- 期望：与 `affinity.ts:159-162` 的 `countedRemark` 一样使用 `?? builtinRemark(kind)` 兜底，非有限/负计数返回内置首句。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator interacting with corrupt affinity counters still gets a defined reaction and finite state」）。

### RMK-C2：`normalizePetRemarks` 先 trim 后 slice 到 120，截断处可留下尾部空白且不幂等
- 对应不变量：`RMK-C2`
- 位置：`src/remarks.ts:131-136`
- 最小复现：

```ts
import { normalizePetRemarks } from './src/remarks.ts'
const first = normalizePetRemarks({ pet: 'a'.repeat(119) + ' b' })
const second = normalizePetRemarks(first)
```

- 实跑输出：first line length 120、endsWith(' ') true、trim 后不等；second line length 119；`first` 与 `second` 不相等。
- 期望：slice 后再次 trim（若为空则丢弃），保证归一化输出行已 trim 且 `normalizePetRemarks(normalizePetRemarks(x))` 幂等。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator normalizing arbitrary remark lines is idempotent and free of edge whitespace」）。

### PST-C1：`loadPetPersist` 把 names/skins/gameplay 的数组当记录映射导入下标键
- 对应不变量：`PST-C1`
- 位置：`src/persist.ts:86,98,117`
- 最小复现：pet.json 写入 `{"names":["Alice"],"skins":["shiny"],"gameplay":[{"stats":{"mood":5},"currencies":{"gold":2},"mode":"work","settledAt":7}],"affinity":{"points":3}}` 后调用 `loadPetPersist(dir)`。
- 实跑输出：`names` = `{"0":"Alice"}`、`skins` = `{"0":"shiny"}`、`gameplay` 键为 `["0"]` 且内容被完整导入。
- 期望：记录映射必须是非数组普通对象；数组容器应被忽略（返回 `{}`），与仓库其他 `isRecord` 解析器一致。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator loading a persisted file with array maps ignores them instead of importing numeric keys」）。

### PST-C2：`loadPetPersist` 的名字截断不是 save/load 往返幂等
- 对应不变量：`PST-C2`
- 位置：`src/persist.ts:84-92`（先 trim 后 `slice(0,20)`）、`src/persist.ts:185-188`
- 最小复现：pet.json 写入 `{"names":{"otter":"a".repeat(19)+" b"}}`；`first = loadPetPersist(dir)`；`savePetPersist(first, dir2)`；`second = loadPetPersist(dir2)`。
- 实跑输出：first name length 20、JSON `"aaaaaaaaaaaaaaaaaaa "`（末尾空格）；second name length 19、JSON `"aaaaaaaaaaaaaaaaaaa"`；两次加载结果不相等。
- 期望：slice 后再 trim（或按码点截断且保持 trim），保证加载结果满足 `load(save(load(x)))` 与 `load(x)` 深度相等。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator round-tripping an overlong persisted name is idempotent and drops the cut trailing space」）。

### LED-C1：`PetLedger.grantTreats/spendTreats` 对非有限 amount 把库存写成 NaN 并返回成功
- 对应不变量：`LED-C1`
- 位置：`src/ledger.ts:136-151`
- 最小复现：

```ts
import { PetLedger } from './src/ledger.ts'
import { emptyPersist } from './src/persist.ts'
const a = new PetLedger(emptyPersist()); a.grantTreats(Number.NaN)
const b = new PetLedger(emptyPersist()); b.grantTreats(3); b.spendTreats(Number.NaN)
```

- 实跑输出：`grantTreats(NaN)` 返回 true 且 stock 变为 NaN；`spendTreats(NaN)` 返回 `{ok:true}` 且 stock NaN；`consumeTreat(Infinity)` 返回 ok 且 stock 保持 Infinity。
- 期望：非有限/非整数 amount 被拒绝（返回 false / `{ok:false}`）或规范化，库存保持有限整数且位于 [0,maxTreats]。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator mutating treat stock with arbitrary amounts never stores non-finite values」、tests/counterexample-pbt.spec.ts「operator rewarding a turn with non-finite turn numbers or clocks is ignored」）。

### GMP-C1：`parseGameplayManifest` 报告错误后仍可返回非 undefined 的块
- 对应不变量：`GMP-C1`
- 位置：`src/gameplay.ts:156-195`（parseEffects 等只用 hooks.error）、`:243`（未知顶层字段用 error 而非 fail）、`:672`（只按 failed 返回）
- 最小复现：

```ts
import { parseGameplayManifest } from './src/gameplay.ts'
const errors: string[] = []
const bad = parseGameplayManifest({
  stats: { hp: { max: 10 } },
  touch: { zones: [{ name: 'z', y0: 0, y1: 1, branches: [{ probability: 0.5, effects: [{ stat: 'ghost', amount: 1 }] }] }] },
}, { stateNames: new Set(['idle', 'work']), error: (m) => errors.push(m) })
```

- 实跑输出：errors = `["gameplay.touch.z.effects: effect references undeclared stat \"ghost\""]`，但 `bad !== undefined`，结果为 `{"stats":{"hp":{"max":10}},"touch":{"zones":[{"name":"z","y0":0,"y1":1,"branches":[{"probability":0.5}]}]}}`；未知顶层字段与 idleDirector 悬空 track 同样返回 `{}` 等非 undefined 块。经 `parsePetManifest` 包装时因 diag.hasErrors 仍失败，但导出的独立解析器未失败关闭。
- 期望：任何 hooks.error 调用都把解析标记为失败并在末尾返回 undefined（与 `fail` 路径一致）。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator parsing arbitrary gameplay objects gets undefined whenever any error is reported」）。

### EVP-C1：`step/start` 未清空 `testCalls`，上一 step 的测试调用 ID 残留
- 对应不变量：`EVP-C1`
- 位置：`src/event-projection.ts:69-71`
- 最小复现：

```ts
import { emptyProjectionRuntime, projectOfficialEvent } from './src/event-projection.ts'
const rt = emptyProjectionRuntime()
projectOfficialEvent({ type: 'tool/call', data: { callId: 'c1', name: 'run_tests', arguments: '{}' } } as never, rt, 1000)
projectOfficialEvent({ type: 'step/start' } as never, rt, 1001)
```

- 实跑输出：after call active `['c1']` tests `['c1']`；after step/start active `[]` tests `['c1']`。
- 期望：step/start 与 turn/start、turn/end 一样清空 testCalls（与 activeTools/stepHadFailure 同步的 per-step 状态）。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator starting a new step drops stale test call ids from the previous step」）。

### MAN-C1：`parseSequences` 接受非法动画名且不告警
- 对应不变量：`MAN-C1`
- 位置：`src/manifest-v2.ts:184-205`（仅校验 phase 名、数组长度 >=5 与元素为字符串，不校验 PetAnimation 成员）
- 最小复现：

```ts
import { parsePetManifest } from './src/manifest-v2.ts'
parsePetManifest({
  petManifestVersion: 2, id: 'p', displayName: 'P', license: 'MIT', renderer: 'sprite2d',
  sprite2d: { spritesheetPath: 'a.webp' },
  sequences: { thinking: ['bogus', 'bogus', 'bogus', 'bogus', 'bogus'] },
}, 'mem')
```

- 实跑输出：`ok: true`，`manifest.sequences` 为 `{"thinking":["bogus","bogus","bogus","bogus","bogus"]}`，warning 数 0。
- 期望：按 `PetAnimation`/`PET_ROW_ORDER` 校验动画名，未知动画警告并整条丢弃（与 `registry.ts:229-234` 的 `normalizeSequences` 一致）。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator parsing arbitrary sequence animation arrays keeps only all-known animations」）。

### REG-C1：frames2d 目录帧排序比较器不满足传递性，顺序依赖 readdir
- 对应不变量：`REG-C1`
- 位置：`src/registry.ts:492-503`（比较器：两方都有尾部数字时按数值比较，否则按字符串字典序）
- 最小复现：取 a=`frame_2.png`、b=`frame_10.png`、c=`frame_1_final.png`，复刻同款比较器排序；以及临时 frames2d 宠物目录放置这三帧后调用 `loadPetRegistry`。
- 实跑输出：cmp(a,b) = -8（a<b）、cmp(b,c) = -1（b<c），但 cmp(a,c) = 1（a>c），构成环；`[a,b,c].sort` 得 `[frame_2, frame_10, frame_1_final]`，`[c,b,a].sort` 得 `[frame_10, frame_1_final, frame_2]`。`loadPetRegistry` 实测解析出的 idle 帧顺序为 `frame_10.png, frame_1_final.png, frame_2.png`（序号 2 排在 10 之后）。
- 期望：比较器为严格弱序（例如缺失索引单独分组或使用稳定排序键），同一文件名集合的帧顺序不随 readdir 枚举顺序变化。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator scanning a mixed numeric and named frame directory gets a deterministic total order」）。

### REG-C2：built-in 资产缓存指纹不覆盖帧文件/model3/spritesheet，修改后返回旧结果
- 对应不变量：`REG-C2`
- 位置：`src/registry.ts:852-880`（`builtinFingerprint` 仅含目录名、pet.json/voice.json 与 decorations/decoration.json 的 statMarker）、`src/registry.ts:882-913`（`loadBuiltinAssets` 命中即返回缓存 entries）
- 最小复现：临时 packageRoot 下建 `assets/miku` frames2d 宠物（pet.json + `thumbs/idle/f_1.webp`）；第一次 `loadPetRegistry`；新增 `f_2.webp`（不改 pet.json）；第二次 `loadPetRegistry`；随后 touch pet.json 再第三次 `loadPetRegistry`。
- 实跑输出：first frames `['/pet/miku/thumbs/idle/f_1.webp']`；second frames（加 f_2 后）仍为 `['.../f_1.webp']`；touch pet.json 后第三次才出现 `['.../f_1.webp','.../f_2.webp']`。
- 期望：缓存指纹覆盖扫描实际读取的全部输入（frames 目录列表、model3.json、spritesheet 等），或仅在真正不可变的安装内复用；资产树变化后下一次 `loadPetRegistry` 应重扫。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator adding a frame file after a built-in frames2d scan sees it on the next load」、tests/counterexample-pbt.spec.ts「operator editing a built-in live2d model closure sees the new references on the next load」）。

### DEC-C1：装饰 durations 先 filter 再比长度，错长数组静默通过并移位
- 对应不变量：`DEC-C1`
- 位置：`src/decoration.ts:140-149`
- 最小复现：

```ts
import { parseDecorationManifest } from './src/decoration.ts'
const base = { decorationManifestVersion: 1, id: 'whale', license: 'MIT', entry: 'a.png', cell: { width: 16, height: 16 }, columns: 2, frameMs: 140, phases: { idle: { from: 0, to: 0 } } }
parseDecorationManifest({ ...base, durations: [100, 'bad', 100] }, 'test')
```

- 实跑输出：`[100,"bad",100]` → ok true、durations `[100,100]`、warnings `[]`；`[100,100,9999]` → ok true、durations `[100,100]`、warnings `[]`。
- 期望：先校验原始数组长度必须等于 columns 且每项为 [1,2000] 整数，否则警告并整体回退到常量 frameMs；不得丢弃非法项后让长度偶然匹配。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator parsing arbitrary decoration durations accepts only an exact-length all-valid array」）。

### MOD-C1：model3 的 FileReferences/Motions 数组与非数组 Textures 被静默当作空闭包
- 对应不变量：`MOD-C1`
- 位置：`src/model3.ts:9-12`、`:24-26`、`:38-51`、`model3MotionGroups` :55-62
- 最小复现：

```ts
import { collectModel3References, model3MotionGroups } from './src/model3.ts'
collectModel3References({ FileReferences: [] })
collectModel3References({ FileReferences: { Textures: 'a.png' } })
collectModel3References({ FileReferences: { Motions: [] } })
model3MotionGroups({ FileReferences: { Motions: ['x'] } })
```

- 实跑输出：前三条均为 `{"references":[],"errors":[]}`；`model3MotionGroups` 返回 `['0']`（把数组下标当成 motion group）。
- 期望：FileReferences/Motions 必须是非数组普通对象，否则报错（沿用 has no FileReferences / not an object 诊断）；Textures 非数组时报错而不是静默忽略。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator collecting references from arbitrary array FileReferences gets an error instead of an empty closure」、tests/counterexample-pbt.spec.ts「operator collecting references from malformed Textures or Motions containers gets errors」）。

### VP-C1：`mergeVoicePacks` 丢弃未声明的 whisper categories/results 子键
- 对应不变量：`VP-C1`
- 位置：`src/voice-pack.ts:425-427`（`overrides.whispers = { ...overrides.whispers, ...layer.overrides.whispers }` 只做顶层合并）
- 最小复现：

```ts
import { mergeVoicePacks, normalizeVoicePack } from './src/voice-pack.ts'
const g = normalizeVoicePack({ whispers: { categories: { thinking: ['G-think'], writing: ['G-write'] }, results: { pass: ['G-pass'], fail: ['G-fail'] } } })
const p = normalizeVoicePack({ whispers: { categories: { thinking: ['P-think'] }, results: { pass: ['P-pass'] } } })
mergeVoicePacks(g, p)?.overrides.whispers
```

- 实跑输出：`{"categories":{"thinking":["P-think"]},"results":{"pass":["P-pass"]}}`，global 的 writing 与 fail 子键全部丢失。
- 期望：按 `README.zh.md:140`「status/tools/whispers 逐键合并、任何层缺失的槽位回落下一层」：categories、results 内部也按子键合并，未覆盖的 writing/fail 保留 global 值。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator merging voice packs keeps every whisper category and result key with later layers winning」）。

### VP-C2：panel.stats 先校验占位符再截 80 字符，可切出未闭合 `{`
- 对应不变量：`VP-C2`
- 位置：`src/voice-pack.ts:61-80`（normalizeLine 仅对 VOICE_LINE_MAX=160 做悬挂 `{` 截断）、`:255-256`（stats 在 normalizeLine 之后 `.slice(0, VOICE_STAT_MAX=80)`）
- 最小复现：

```ts
import { normalizeVoicePack } from './src/voice-pack.ts'
normalizeVoicePack({ panel: { stats: { rank: 'x'.repeat(79) + '{rank}' } } })
```

- 实跑输出：rank line length 80，endsWith `{`，dangling brace true，warnings `[]`；另一输入 `'y'.repeat(75)+'{n} {n} {n}'` 截出 `'...{n} {'`。
- 期望：80 字符截断后再执行悬挂占位符截断（或先按最终上限校验），归一化输出不包含未闭合 `{`。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator normalizing long panel stats and labels never leaves an unterminated placeholder」）。

### CH-C1：`looksLikeTestTool` 在非命令字段中命中测试关键词即误报
- 对应不变量：`CH-C1`
- 位置：`src/chatter.ts:514-532`（参数可解析为对象但无 command/code 时，haystack 仍为整段 JSON 文本）
- 最小复现：

```ts
import { looksLikeTestTool } from './src/chatter.ts'
looksLikeTestTool('grep', JSON.stringify({ pattern: 'npm test' }))
looksLikeTestTool('read', JSON.stringify({ file_path: '/docs/pytest-guide.md' }))
looksLikeTestTool('web_search', JSON.stringify({ query: 'vitest' }))
```

- 实跑输出：三条分别返回 `true`、`true`、`true`（既有测试标题为 does not misfire on ordinary tools or mentions in generic code，但仅测了不含关键词的模式）。
- 期望：参数为对象时只检查 command/code 字段（字段存在时），不存在 command/code 时仅在 tool 名匹配或无法解析参数时按约定判断，不扫描 pattern/query/file_path 等无关字段。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator searching for a test command in grep patterns is not classified as running tests」）。

### ROUTE-C1：合成 pet.json 分支绕过 `assetCaps.manifest`
- 对应不变量：`ROUTE-C1`
- 位置：`src/routes.ts:310-323`（synthesized 分支直接 `res.end(body)`，未比较 caps.manifest）
- 最小复现：用 `loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '', extra: [{ id: 'solo', displayName: 'Solo', spritesheetPath: 'x.webp' }] })` 得到无 pet.json 的合成条目；`makePetRoutes({ service: { registrySnapshot: () => registry }, ctx: {}, assetCaps: { manifest: 10, image: 10, model: 10 } })`；请求 `GET /pet/solo/pet.json`。
- 实跑输出：synthesized status 200、bodyBytes 2656、content-length 2656（cap 10）；同 cap 下磁盘存在 pet.json 的宠物请求返回 413。
- 期望：合成 manifest 与磁盘 manifest 共用同一 `caps.manifest` 上限，body.byteLength > cap 时返回 413。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator requesting a synthesized pet manifest larger than the manifest cap gets 413」）。

### WTG-C1：work-tick-gate 以 0 为哨兵，reset 后在 now<window 时仍拒绝首次放行
- 对应不变量：`WTG-C1`
- 位置：`src/client/work-tick-gate.ts:17-28`（lastAdjudicatedAt 初值与 reset 均为 0，判断 `at - lastAdjudicatedAt < window`）
- 最小复现：

```ts
import { createWorkTickGate } from './src/client/work-tick-gate.ts'
let now = 0
const gate = createWorkTickGate(() => now)
gate.allow(1000) // false
now = 500; gate.reset(); gate.allow(1000) // false
now = 1000; gate.reset(); gate.allow(1000) // true
```

- 实跑输出：now=0 首次 allow false；reset 后 now=500 allow false；now=1000 allow true。
- 期望：reset 与创建后下一次 allow 无条件放行（与既有测试标题 arms immediately after a reset 一致），哨兵用 -Infinity 或 nullable 字段，不与合法单调时钟 0..window 冲突。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator resetting the work tick gate allows the next tick on any finite clock epoch」）。

### SVC-C1：`service.setConfig` 对 NaN 显示参数不设防，display 变成 NaN
- 对应不变量：`SVC-C1`
- 位置：`src/service.ts:629-636`（`Math.round(Math.min(1024, Math.max(32, next.size)))` 等对 NaN 传播）、`:650-665`（applySettingsSection 同款夹紧）
- 最小复现（vitest 实测）：在临时 registry 上构造 `PetService`，调用 `await service.setConfig({ size: Number.NaN, bubbleScale: Number.NaN })`。
- 实跑输出：`ok: true`，`Number.isNaN(result.display.size) === true`、`Number.isNaN(result.display.bubbleScale) === true`，`service.display()` 同样为 NaN（JSON 持久化时变 null，重载才恢复默认）。
- 期望：与 `loadPetPersist` 的 finiteNum 策略一致，对非有限输入保持原值或回落默认值，输出字段恒有限并落在钳位区间。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator configuring display values with non-finite numbers keeps every clamped field finite」）。

### F2D-C1：frames2d `validateConfig` 接受 Infinity/1e400 duration
- 对应不变量：`F2D-C1`
- 位置：`src/client/renderers/frames2d.ts:52-57`（`durations.some(d => typeof d !== 'number' || !(d > 0))` 未检查 Number.isFinite）
- 最小复现：

```ts
import { frames2dRenderer } from './src/client/renderers/frames2d.ts'
frames2dRenderer.validateConfig({ tracks: { idle: { frames: ['a.webp'], durations: [Infinity], loop: true } }, phases: { idle: 'idle' } })
frames2dRenderer.validateConfig(JSON.parse('{"tracks":{"idle":{"frames":["a.webp"],"durations":[1e400],"loop":true}},"phases":{"idle":"idle"}}'))
```

- 实跑输出：两者都不抛错，返回 `durations: [Infinity]`；后续 `setTimeout(tick, Infinity)` 在 JS 运行时溢出为 1ms。
- 期望：校验改为 `typeof d !== 'number' || !Number.isFinite(d) || d <= 0` 并抛错，维持失败关闭契约。
- 状态：fixed（提交 021b67b；回归：tests/counterexample-pbt.spec.ts「operator validating arbitrary frames2d durations rejects non-finite and over-range values」）。

## 验证方法说明

- 新增测试文件（均仅新增，未改 src/既有测试）：`tests/invariants-core.spec.ts`（12 条）、`tests/invariants-gameplay.spec.ts`（3 条）、`tests/invariants-assets.spec.ts`（11 条）、`tests/invariants-host.spec.ts`（13 条）、`tests/invariants-client.spec.ts`（9 条），合计 48 条；全部用 `forAll`/`arb`（固定 seed）或小域穷举，标题以角色开头，块内 `// Given // When // Then`，不使用 sleep、vi.mock、vi.spyOn。
- 验证命令与结果：`pnpm exec vitest run tests/invariants-*.spec.ts` → 5 files / 48 tests passed；`pnpm exec vitest run tests/counterexample-pbt.spec.ts` → 25 tests passed；`pnpm test` → 68 files / 806 tests passed；`pnpm typecheck` → 通过。
- 反例验证方式：使用 `node --input-type=module -e` 直接导入纯逻辑模块（TS 类型擦除可运行）复现；`service.setConfig` 因涉及 cordis 构造，用临时 vitest 探针在 `tests/invariants-host.spec.ts` 中实跑后移除探针。所有反例均未修改 src。
- 未覆盖/局限：`static-audit` 的 3 条（`REG-05`、`ROUTE-03`、`F2D-03`）依赖私有闭包状态或内部计数，未做自动化证明；`existing-test` 仅核对当前 HEAD 中存在的测试文件与用例标题，未重复编写同类测试。

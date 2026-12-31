---
name: dsh-pet-developer
description: Create a pet for this repository (dsh-pet), and submit it here — pet assets live under assets/<id>/ and the contracts are owned by this repository (contracts/pet-manifest-v2.schema.json for the sprite2d / live2d / frames2d renderers with the src/manifest-v2.ts validator, plus the voice-pack and status-decoration contracts); validate with the scripts/dsh-pet.cjs CLI plus pnpm typecheck and pnpm test, then open the pull request. The dsh-web monorepo consumes the published @linxin666/dsh-pet package and reads the pet content pinned by the submodule gitlink when building the market. Use when the user asks to create/add/develop/接入 a pet (宠物), build or calibrate a pet spritesheet, register a custom pet, author a status decoration or voice pack, or asks how pets are discovered and rendered.
whenToUse: 用户要新建/开发/接入一只宠物（桌面宠物、dsh-pet）、制作或校准宠物图集与 pet.json、制作语音包（voice.json）或状态装饰（decoration.json）、把宠物贡献进本仓库的资产目录，或询问宠物如何被发现与渲染。美术与图集生成参考 hatch-pet skill；皮肤走 dsh-skins 仓库的 dsh-skin-developer skill。
disable-model-invocation: true
user-invocable: true
---

# 宠物开发者（dsh-pet 多宠物注册表）

宠物的制作与接入都在本仓库（[dsh-pet](https://github.com/zhu1090093659/dsh-pet)）进行；dsh-web 把它作为子模块挂在 `satellites/dsh-pet`。一只宠物是 `assets/<id>/` 下的一个目录加一份 manifest，新增宠物不需要改宿主或客户端代码。契约归本仓库所有：宠物清单见 [contracts/pet-manifest-v2.schema.json](../../../contracts/pet-manifest-v2.schema.json)，权威实现 [src/manifest-v2.ts](../../../src/manifest-v2.ts)——v2 显式声明 `renderer`（`sprite2d` / `live2d` / `frames2d`），`license` 必填；语音包契约见 [contracts/voice-pack-v1.schema.json](../../../contracts/voice-pack-v1.schema.json)；状态装饰契约见 [contracts/status-decoration-v1.schema.json](../../../contracts/status-decoration-v1.schema.json)（权威实现 `src/decoration.ts`，内置 `assets/decorations/` 加用户目录 `$DSH_HOME/pets/decorations/<id>/`）；第三方素材声明见 [THIRD_PARTY_NOTICES.md](../../../THIRD_PARTY_NOTICES.md)。字段清单、图集几何、语音包与装饰的校验规则以本仓库的 [CONTRIBUTING.md](../../../CONTRIBUTING.md) 和 [README.md](../../../README.md) / [README.zh.md](../../../README.zh.md) 为准，本技能不重复。

## 1. 工作命令（在本仓库或其 dsh-web 子模块检出里执行）

```sh
# 在 dsh-web 克隆里开发时，本仓库是其子模块；也可以直接 clone dsh-pet
git submodule update --init satellites/dsh-pet     # 在 dsh-web 根执行
git -C satellites/dsh-pet checkout main            # 子模块停在 gitlink 固定提交（detached）时先切到 main；独立 clone 已在 main 则跳过
cd satellites/dsh-pet                              # 独立克隆 dsh-pet 时从仓库根开始
pnpm install
node scripts/dsh-pet.cjs validate <dir>          # manifest + 声明资产 + Live2D 引用闭包 + voice.json；逐条打印拒绝原因
node scripts/dsh-pet.cjs install <dir> [--force] # 校验后复制进 $DSH_HOME/pets/<id>/；注册表在宿主启动时构建，重启对应 dsh web 生效（运行中的用户宿主只能由用户自己重启）
node --test scripts/dsh-pet-migrate-v2.test.mjs scripts/dsh-pet.test.mjs  # 脚本测试（CI 显式跑）
pnpm typecheck
pnpm test                                        # vitest，含 manifest 形态校验
pnpm build                                       # 生成 lib/（git-ignored，不提交）
```

`package.json` 提供 `build` / `test` / `typecheck` / `prepare` / `pet:cli`；宠物相关维护脚本是 `scripts/dsh-pet.cjs`（校验/安装 CLI）与 `scripts/dsh-pet-migrate-v2.mjs`（v1 manifest 迁 v2，默认 dry-run，`--write` 落盘并留 `.bak`，附测试）。`lib/` 在本仓 `.gitignore` 中被忽略、不入库。`node scripts/dsh-pet.cjs install` 写入当前环境 `$DSH_HOME/pets/`（缺省 `$HOME/.dsh`），探针测试要指定 scratch `DSH_HOME`，不要写到用户真实 home。dsh-web 的根 `package.json` 里没有任何名字含 pet 的脚本，宠物命令都在本仓库。

## 2. 投稿流程（PR 开在本仓库）

- **资产目录与分发方式**：新增宠物资产都放在本仓 `assets/<id>/`（dsh-web 市场构建按 gitlink 从本仓 `assets/` 目录读取宠物内容）。`package.json` 的 `files` 白名单决定哪些内置宠物随 npm 包分发（当前为白名单内列出的少数默认宠物加 `assets/decorations`），其余 `assets/` 下的宠物通过 Workshop / dsh-market.com 按需安装到用户的 `$DSH_HOME/pets/<id>/`——**「不随 npm 包附带」不等于「不放在本仓 `assets/`」**。宠物插件代码改动则属于本仓源码变更，按常规包开发流程走。
- **分支与提交**：`main` 受 GitHub ruleset `main-branch-policy` 保护（要求 PR、0 个必需审批、必需检查 `migrate script, typecheck, test and build`、禁止非快进与删除）。只有 ruleset `bypass_actors` 中的具名 User 账号（当前为 `zhu1090093659` 和 `Aa728848`，以 `gh api repos/zhu1090093659/dsh-pet/rulesets` 实时返回为准）可直接 push；其余人（含不在 bypass 名单的协作者）一律对 `main` 开 PR 并等必需检查通过。Conventional Commits（`feat(pet): ...`），无 emoji。
- **PR 模板的宠物投稿清单**：`pet.json` 为 v2 manifest（`petManifestVersion: 2`、小写 kebab `id`、`displayName`、`author`、`license`、`renderer` 与对应渲染器块）；`node scripts/dsh-pet.cjs validate assets/<id>` 通过；sprite2d 图集遵循契约规定的列数与状态行序（具体几何以 `src/manifest-v2.ts` 与 README 当前契约表为准，未用格全透明）或 live2d / frames2d 轨道覆盖所需状态；`pnpm test` 与 `pnpm typecheck` 通过；美术资产获再分发授权并注明来源。
- **测试与决策记录**：行为改动带测试，纯 UI 改动至少一条挂载断言；非平凡改动在本仓库 `.agents/notes/` 按 [README.md](../../../.agents/notes/README.md) 补单文件 `.md` 决策记录。
- **进商店**：资产 PR 合并进本仓 `main` 后，还要由维护者在 dsh-web 把 `satellites/dsh-pet` gitlink 移到远端可达提交并推送 `dev`；`market/dist` 在 dsh-web 是 **git-ignored 构建产物，不提交入库**，线上由 `.github/workflows/deploy-market.yml` 拉取 pinned 输入、重建并校验 `market/dist` 后部署。三步纪律见 dsh-web [CONTRIBUTING.md](https://github.com/zhu1090093659/dsh-web/blob/dev/CONTRIBUTING.md)。若宠物插件本体（`src/` 或运行时契约）也变了，市场只更新资产内容，桌面/宿主运行的新插件代码还需发卫星 npm 包并让聚合包对齐精确版本后才能到达用户安装，两者不要混为一谈。

## 3. dsh-web 这一侧（消费者）

- dsh-web 以已发布 npm 包 `@linxin666/dsh-pet` 消费宠物插件；宠物资产内容的改动向本仓库提 PR，不是向 dsh-web 提。外部作者向 dsh-web 勾选「新宠物收录」类型的 PR 会被 dsh-web 的 `.github/workflows/reject-non-content-pr.yml` 关闭并指向本仓（owner/bot/write 权限协作者在该工作流中豁免）。
- 市场构建读取的宠物内容来自 dsh-web 子模块 **gitlink 记录的提交**（读取索引中的 gitlink，而非子模块当前 HEAD）；`market-inputs.lock.json` 把 `pet` 输入映射到本仓库的 `assets/` 目录。
- dsh-web 的 `pnpm market:fetch` 按索引钉版把宠物输入物化到 `.market-inputs/`：子模块工作树正好在 pinned 提交上时复制工作树，否则下载该提交 tarball；`--force` 强制重取。偏离 pinned 提交的子模块工作树在不加 `--local` 时会被忽略并打印提示。
- `pnpm market:fetch --local` 读取子模块当前工作树用于本地预览；由此生成的 `market/dist` 来自未 pin 内容（且 dsh-web 里 `market/dist` 本来就不入库），其 off-pin 缓存会让 `market:check` 失败。预览完用默认 `pnpm market:fetch` 恢复 pinned 缓存。
- 开发循环：编辑本仓 `assets/<id>/` 并通过 `node scripts/dsh-pet.cjs validate` 后，在 dsh-web 里用 `pnpm market:fetch --local --force` 与 `pnpm market:build` 生成本地 `market/dist` 查看市场产物。要在干净检出本地跑通 `pnpm market:check`（完整 dist 比对），先按 `deploy-market.yml` 顺序构建试穿壳：`npm ci --prefix market/shell --legacy-peer-deps --no-audit --no-fund && npm run build --prefix market/shell`，再跑默认 `pnpm market:fetch` → `pnpm market:build` → `pnpm market:check`。
- dsh-web 的 `pnpm market:check` 校验**本地磁盘上的 `market/dist`** 与 pinned `.market-inputs` 重算结果一致（先查 pin 缓存再比对内容，拒绝 `--local` off-pin 缓存）；`market/dist` git-ignored，`git ls-files market/dist` 为 `0`。

## 4. 验收清单

- [ ] 宠物目录在本仓库 `assets/<id>/`，manifest 满足 `contracts/pet-manifest-v2.schema.json` 与 `src/manifest-v2.ts`（v2 必填 `license`，投稿还需 `author`）
- [ ] `node scripts/dsh-pet.cjs validate assets/<id>` 通过
- [ ] 本仓库里 `node --test scripts/dsh-pet-migrate-v2.test.mjs scripts/dsh-pet.test.mjs`、`pnpm typecheck` 与 `pnpm test` 通过
- [ ] 美术资产获再分发授权并注明来源（第三方角色与素材见 THIRD_PARTY_NOTICES.md）
- [ ] 非平凡改动已按本仓 `.agents/notes/README.md` 添加单文件 `.md` Note；未把 git-ignored 的 `lib/` 加入提交
- [ ] PR 开在本仓库（不是 dsh-web），按本仓库 PR 模板逐项勾选并附验证记录
- [ ] 进市场的改动：本仓提交已推送远端，dsh-web 移动 gitlink 后可用 pinned 输入跑通 `market:fetch` → `market:build` → `market:check`，且未提交 `market/dist`；推 `dev` 后核对 `deploy-market.yml` 跑绿

## 5. 常见坑

- **在 dsh-web 里找宠物 CLI**：dsh-web 根 `package.json` 没有 `pet:*` 脚本；`scripts/dsh-pet.cjs` 与测试都在本仓库。
- **`node scripts/dsh-pet` 少写 `.cjs` 后缀直接失败**：文件名是 `scripts/dsh-pet.cjs`（或在子模块内用 `pnpm pet:cli`）。
- **以为非默认宠物不该放在本仓 `assets/`**：`assets/` 正是市场构建读取全部宠物资产的来源；`files` 白名单只控制 npm 包内附带哪些默认宠物。
- **把宠物改动留在子模块工作树或只本地提交不推远端**：只改子模块工作树主仓 `git add` 收不到；gitlink 指向未推上卫星远端的本地提交会让全新克隆和 CI `market:fetch` 拉 tarball 404。
- **把 `market/dist` 或 `lib/` 提交进仓**：dsh-web 的 `market/dist` 和本仓的 `lib/` 都是 git-ignored 构建产物；线上市场产物由 `deploy-market.yml` 在 CI 上重建。
- **拿 `--local` 缓存跑 `market:check` 或预览后不恢复 pin**：`--local` 导致 off-pin 缓存，会让 `market:check` 判失败；正式验证重新跑默认 `pnpm market:fetch`。
- **探针安装写到用户真实 `$DSH_HOME/pets/`**：用 `node scripts/dsh-pet.cjs install` 前先设隔离的 `DSH_HOME`；运行中的用户 `dsh web` 只能由用户重启。

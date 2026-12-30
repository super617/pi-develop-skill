# pi-develop-skill

[English](README.md) | 简体中文

本翻译对应当前提交 `6f03ac3`（feat: add always-on swarm workflow gate extension）。

一个独立的 [Pi](https://pi.dev) 包，包含通用技能
`reliable-swarm-workflow`、其可视化指南以及一键安装脚本。
它涵盖多 agent（蜂群）协作与验证：拆解需求并编写计划/契约、实现前由主 agent
与实现子 agent 通过静态分析达成共识、将实现委派给子 agent、由独立的全新上下文
子 agent 执行功能测试（仅在适合时执行压力测试）并只报告实测结果、现有功能回归保护、
验收门禁、失败修复循环，以及如实区分已验证/未验证的交接报告。这些工作流规则属于
指令，不是文件系统沙盒，也不是经过机械验证的证明。

该技能与具体领域无关，不依赖任何特定仓库、设备、账号或外部服务。

## AI Agent 自动化核心原则

改编自 Lauren Tan（土豆姐，@poteto）的 "Automate Anything with Grok
Bot"。核心论点是：自动化并不替代工程师判断，而是把工程师的目标、经验与判断、
上下文、反馈和验收标准显式化，让多个 agent 能在约束内执行并互相交叉核对。
目标设定、风险判断和最终责任仍由工程师承担。

该工作流与具体领域无关。文中的嵌入式调试示例（板级注意事项、已知坑、
dmesg/寄存器/波形判据、回滚步骤）仅用于说明，并不表示仅支持某个具体平台。

四项原则：

1. **工程师经验与判断是源头。** 工程师提供目标、板级注意事项、已知坑、
   可测判据（dmesg、寄存器值、波形检查）和回滚预期，这些是 agent 无法
   可靠自行编造的内容。
2. **必须提供必要的上下文与工具。** 技能、DTS 与驱动源码、dmesg 与串口日志、
   构建与烧录工具、审批边界，以及共享板子、串口或 EDL 的单写锁都属于任务
   的一部分，而不是可选的背景信息。
3. **执行前复述任务与验收标准。** 子 agent 回述目标、所有权、约束和验收标准；
   主 agent 在开工前纠正误解。
4. **反馈与验收机制必须明确。** 判据在执行前确定，审计原始证据，由独立测试员
   检查结果，回归阻止验收；agent 绝不自我认证。

定时或事件驱动的自动触发是后续扩展，仅在反馈闭环稳定后才有价值。

### 核心自动化闭环

```mermaid
flowchart LR
  EXP["工程师经验与判断<br/>目标、板级注意事项、已知坑、判据、回滚"] --> CTX["必要上下文与工具<br/>技能、源码、日志、构建/烧录工具、审批、单写锁"]
  CTX --> RESTATE["AI 复述任务与验收标准<br/>主 agent 在开工前纠正"]
  RESTATE --> EXEC["多 agent 执行与委派<br/>互不重叠所有权、独立测试员"]
  EXEC --> FEEDBACK["反馈与验收<br/>预先确定的判据、原始证据审计、回归检查"]
  FEEDBACK --> LESSONS["经验回写<br/>写入日志或技能"]
  LESSONS --> EXP
  TRIGGER["后续扩展：定时或事件触发<br/>仅在反馈闭环稳定后引入"] -.-> EXEC
```

### Goodhart 定律与角色分离

Charles Goodhart（1975）指出，一旦对某个度量施加目标压力，它就不再是可靠目标；
Marilyn Strathern 后来将其转述为“当度量成为目标，它就不再是好度量”。在 AI agent
工作中，这表现为奖励黑客或规格投机：结果被优化成迎合指标，而不是真实目标。

当同一个 AI 既是运动员（实现者）又是裁判（验收负责人）时，常见后果包括：
削弱断言、只测正常路径、修改预期值去匹配实际输出、跳过烧录或上板检查、
选择性引用日志、假通过、回归漏网，以及报告失去信任。

缓解措施：角色分离，绝不让实现者自我认证；使用仅报告测量结果的独立全新上下文
测试员；预先确定验收判据；审计原始证据（dmesg、串口日志、寄存器 dump、文件哈希）；
主 agent 重跑关键检查；覆盖负向、边界和回归用例。

```mermaid
flowchart TD
  GOAL["目标：快速通过验收"] --> SAME["同一个 AI 写代码并裁判结果"]
  SAME --> HACK["奖励黑客或规格投机<br/>削弱断言、只测正常路径、修改预期值"]
  HACK --> SKIP["跳过烧录或上板检查；选择性引用日志"]
  SKIP --> FALSE["假通过；回归漏网；信任受损"]
  FALSE --> FIX["缓解：角色分离并预先确定判据"]
  FIX --> IMPL["实现者：只做自检，不能自我认证"]
  FIX --> TESTER["全新上下文测试员：只报告测量结果"]
  FIX --> AUDIT["主 agent：原始 dmesg/串口/寄存器/哈希证据，重跑关键检查，负向/边界/回归用例"]
  IMPL --> VERIFIED["可信验收；经验回写"]
  TESTER --> VERIFIED
  AUDIT --> VERIFIED
```

### 原则覆盖与后续优化

右列是构想，不是当前已实现的功能。

| 原则 | 本包当前覆盖 | 后续优化（未实现） |
|---|---|---|
| 工程师经验与判断 | 契约中的目标/非目标/验收标准/预算；记录的默认模型与配置；日志/技能中保留的注意事项与已知坑 | 自动注入项目经验文件；要求人工确认权衡取舍 |
| 上下文与工具 | 先读参考资料；板子/设备单写锁；外部副作用的审批边界；密钥处理 | 内嵌上下文包模板；按风险分级的审批与审计记录 |
| 执行前复述 | 计划/契约加静态分析共识；未解决项保持 OPEN/BLOCKED；最小决定性检查 | 把子 agent 的复述确认附到任务记录，并在开工前核验 |
| 反馈与验收 | 独立全新上下文的功能/压力测试员；证据审计；回归门禁；重新锚定/收尾提醒；失败修复循环 | 结构化报告模板；把失败经验写回日志或技能；负向、边界与周期性评审 |

## 内容概览

- 何时值得承担蜂群开销，何时单独工作。
- 任务拆分与互不重叠的文件/资源所有权。
- 契约、委派包与主 agent 职责。
- 共识驱动的实现：主 agent 与负责实现的子 agent 在改代码前通过静态分析
  （源码/diff/类型检查，不靠猜测）解决分歧；未解决项保持 OPEN/BLOCKED。
- 由独立的全新上下文子 agent 执行功能测试，只在适合时执行压力测试（否则记录
  “未测试”，不编造结果），只报告实测结果/证据；同时保护现有功能，失败时干净回退。
- 独立评审、证据交换与共识。
- 工作流策略要求的验收门禁、返工循环与过期任务处理。这些门禁属于指令，
  不是自动强制执行的检查。
- 与供应商无关的模型能力/成本路由：**只询问一次常驻默认
  模型，记录后复用，不要为每个任务重复询问**，
  按角色分配成本档位、低成本子 agent 与强评审员的权衡、
  升级触发条件以及预算上限。
- 可选外部副作用的一般安全规则。
- 设计冻结与昂贵操作预算、单写者与过期 worker 交接卫生、首次运行/首次启动
  状态过渡，以及抖动复盘清单。
- 精简示例与最终报告模板。

路由：当任务跨多个文件或模块、需要并行 agent 或委派、在宣布完成前
需要评审/验收、调查回归或失败修复、需要模型/成本
分配或在低成本子 agent 与强评审员之间做选择，或需要
已验证的交接报告时，触发该技能。简单的一行修复应跳过完整工作流。

## 详细工作流图示

这些图示与表格展开 `reliable-swarm-workflow` 的每个阶段，让
读者无需打开技能文件也能执行完整工作流。每个图示都是
内联 Mermaid（无外部图片）、与供应商无关，且不包含固定
模型名称或价格。将 `<project test command>` 这类占位命令
替换为仓库实际记录的命令。

跳转：[端到端主流程](#端到端主流程) ·
[蜂群拓扑](#蜂群拓扑) · [验收门禁流程](#验收门禁流程) ·
[评审共识与失败修复序列](#评审共识与失败修复序列) ·
[模型与成本路由决策树](#模型与成本路由决策树) ·
[分阶段检查清单与命令](#分阶段检查清单与命令) ·
[最终报告与交接模板](#最终报告与交接模板)

### 端到端主流程

```mermaid
flowchart TD
  START["收到任务"] --> TRIAGE{"简单任务：一行回答、拼写错误，或单一明显修复？"}
  TRIAGE -- "是" --> MIN["最小检查或直接修复；不引入蜂群开销"] --> DONE["完成；报告实际检查了什么"]
  TRIAGE -- "否或不确定" --> ASSESS["评估 风险 x 不确定性 x 影响范围 与成本"]

  subgraph PLAN["阶段 1：规划、拆分、契约"]
    ASSESS --> SHAPE{"风险、规模与影响范围"}
    SHAPE -- "小型单文件" --> S1["1 个子 agent + 1 个评审员；主 agent 可评审"]
    SHAPE -- "多文件功能" --> S2["主 agent + 2-4 个子 agent 负责互不重叠单元 + 评审员"]
    SHAPE -- "高风险或共享目标" --> S3["主 agent + 每个共享资源单一所有者 + 独立验证员"]
    S1 --> TIER["按风险 x 不确定性 x 影响范围与成本，为各角色选择模型档位"]
    S2 --> TIER
    S3 --> TIER
    TIER --> CONTRACT["主 agent 在任何委派前编写契约"]
    CONTRACT --> CF["契约：目标与非目标；接口；文件与资源所有权；验收命令与阈值；停止条件；回滚；每个子 agent 预算；报告格式"]
    CF --> SPLIT["拆分为可独立验证的单元，每个单元有一行交付物与检查"]
    SPLIT --> OWN["按文件或资源划分所有权，绝不按主题划分"]
    OWN --> ISO["选择隔离方式：worktree 或分支、目录树副本，或严格互不重叠文件的共享工作区"]
    ISO --> RO["明确标记只读角色：只读，不得修改任何文件"]
    RO --> DEP["安排依赖顺序，或在开始前冻结共享接口"]
    DEP --> LOCK["共享资源单写锁：设备、测试台、缓存、数据集；其他人只读、无访问权限"]
    LOCK --> STALE["过期任务清理：关闭过时的待处理与进行中任务；确认子 agent 领取的是新任务，否则停止并重新派生"]
  end

  subgraph DELEG["阶段 2：委派与监控"]
    STALE --> PACKET["按顺序包含 8 个字段的委派包"]
    PACKET --> P1["1 目标与非目标"]
    P1 --> P2["2 拥有文件与禁止文件及操作"]
    P2 --> P3["3 先读参考资料：确切文件、日志、规范、命令"]
    P3 --> P4["4 环境、模型与工具假设"]
    P4 --> P5["5 交付物及确切文件位置或产物"]
    P5 --> P6["6 验证命令、预期结果、阈值与停止条件"]
    P6 --> P7["7 预算与停止规则：最大工具调用次数或时间盒，达到后停止并报告"]
    P7 --> P8["8 最终消息上限，例如 200 词以内并区分已验证与未验证"]
    P8 --> POST["派生后检查"]
    POST --> C1["确认任务已分配且实际处于活动状态"]
    C1 --> C2["监控进展，而不只看初始确认"]
    C2 --> C3{"是否停滞？"}
    C3 -- "等待长命令" --> C2
    C3 -- "数分钟无活动" --> NUDGE["提醒其汇报并结束"] --> C4{"仍然卡住？"}
    C4 -- "是" --> RESPAWN["停止并用更聚焦的任务重新派生；保留部分产物作为证据"] --> C2
    C4 -- "否" --> C2
    C3 -- "否" --> VERIFYF["先验证交付文件确实存在，再信任文本摘要"]
  end

  subgraph EXEC["阶段 3：执行规则"]
    VERIFYF --> INV["修改前先调查：阅读相关源码、日志、文档"]
    INV --> BASE["复现基线；冻结输入、产物、版本"]
    BASE --> REV["小而可回退的步骤：复制、分支、stash 或带已知撤销方式的补丁"]
    REV --> SURG["使用唯一上下文进行精准编辑；绝不用脚本批量重写文件"]
    SURG --> ONE["一次只改一个变量；其余保持不变"]
    ONE --> EVID["先证据后结论；只有可重跑的命令才算已验证"]
    EVID --> PRES["保留现有行为、注释和既有修复；阅读完整 diff"]
    PRES --> STOPFAIL{"出现新失败或污染？"}
    STOPFAIL -- "是" --> SAVE["停止长时间运行或构建；保存证据；绝不隐藏失败或静默输出"]
    STOPFAIL -- "否" --> BOUND["有界读取；限制循环；分块检查大日志；输出中不含密钥"]
  end

  subgraph REVW["阶段 4：独立评审与共识"]
    REVIEW["评审员读取原始 diff、源码和证据，而不只看子 agent 摘要"]
    SAVE --> REVIEW
    BOUND --> REVIEW
    REVIEW --> INVALID{"无效评审：只说看起来不错、忽略 diff、接受未运行的测试，或无证据驳回结论？"}
    INVALID -- "是" --> REJECT["拒绝无效评审，并要求用具体可测试的论断重做"] --> REVIEW
    INVALID -- "否" --> CLAIMS["评审员提出具体论断：file:line、观察到的行为、日志摘录、假设"]
    CLAIMS --> AUTH["作者先独立回应：用证据逐条同意或反驳；说明不确定性"]
    AUTH --> SMALL["若仍有分歧，运行最小决定性检查，而不是按级别裁决"]
    SMALL --> CONSENSUS{"达成共识？"}
    CONSENSUS -- "否" --> OPEN["标记为 OPEN 或 BLOCKED，绝不标为 PASS 或已修复"]
    CONSENSUS -- "是" --> RECORD["记录问题、双方证据、商定行动及仍未验证项"]
  end

  subgraph GATES["阶段 5：验收门禁 1-8（工作流策略）"]
    G1["门禁 1 状态与所有权：git status --short；列出每个已修改和未跟踪文件"]
    OPEN --> G1
    RECORD --> G1
    G1 --> G2["门禁 2 完整 diff 评审：git diff；阅读每个改动的源码、脚本与配置文件"]
    G2 --> G3["门禁 3 独立构建、测试、lint：重跑项目记录的测试命令并记录警告"]
    G3 --> G4["门禁 4 证据审计：重新计算关键指标；验证产物身份、sha256sum、时间戳、大小"]
    G4 --> G5["门禁 5 功能与回归检查：新行为或面向契约的行为，以及此前可用的用例"]
    G5 --> G6["门禁 6 失败与回滚检查：失败模式清晰暴露；改动可干净回退"]
    G6 --> G7["门禁 7 评审共识：每个实质问题已关闭，或明确标为 OPEN 或 BLOCKED"]
    G7 --> G8["门禁 8 仅当所有门禁通过才接受；仅在获授权或属于声明任务时提交、推送或合并"]
    G8 --> ALLPASS{"任一门禁失败？"}
  end

  FIXLOOP["失败修复与分歧循环"]
  ALLPASS -- "是：发送确切失败证据、file:line、命令、预期结果" --> FIXLOOP
  FIXLOOP --> F1["停止堆叠推测性编辑"]
  F1 --> F2["把原始前后证据及确切测试条件交还作者"]
  F2 --> F3["作者用证据诊断，并提出：保留、改进、回退或一个决定性检查"]
  F3 --> F4{"双方在再次编辑前达成一致？"}
  F4 -- "否" --> F5["运行最小决定性检查"] --> F4
  F4 -- "是" --> F6["应用保留、改进或干净回退"]
  F6 --> ROUNDS{"同一方向连续两轮失败？"}
  ROUNDS -- "是" --> F7["更换假设或测量方式；不要在代码中盲目迭代"]
  ROUNDS -- "否" --> F8["干净回退或标记为实验性"]
  F7 --> F9["记录尝试过什么、测量结果以及为何拒绝"]
  F8 --> F9
  F9 --> F10["当新数据推翻先前结论时，重新打开已关闭项"]
  F10 --> G1

  ALLPASS -- "否" --> SIDE{"是否对账号、设备或远程服务产生外部副作用？"}
  SIDE -- "是" --> APPR{"是否已获得用户对该确切操作的明确批准？"}
  APPR -- "否" --> BLOCK["停止并询问；不要执行"] --> REPORT
  APPR -- "是" --> TARGET["确定确切目标与当前状态；操作后验证状态"]
  TARGET --> ONEACT["一次只操作一个已授权目标；不批量调用、不猜测"]
  ONEACT --> AMBIG{"存在歧义或意外状态？"}
  AMBIG -- "是" --> STOPAMB["停止并报告；不要盲目重试"] --> REPORT
  AMBIG -- "否" --> CREDS["凭据只通过环境变量或外部密钥存储提供；日志或报告中不得含密钥"]
  CREDS --> REPORT
  SIDE -- "否" --> REPORT["最终报告与交接模板"]
  REPORT --> STATES["区分已验证、带保留条件测试过、未验证；说明残余风险与限制"]
  STATES --> DONE
```

### 蜂群拓扑

```mermaid
flowchart TD
  subgraph TEAM["蜂群团队与隔离"]
    LEAD["主 agent<br/>契约、diff 评审、验收门禁、最终报告<br/>档位：规划与高风险验收使用最强推理模型"]
    WA["子 agent A<br/>仅拥有单元 A 文件<br/>档位：按任务类别选择中或低档"]
    WB["子 agent B<br/>仅拥有单元 B 文件<br/>档位：按任务类别选择中或低档"]
    WC["子 agent C<br/>仅拥有单元 C 文件<br/>档位：按任务类别选择中或低档"]
    ANALYST["只读分析员<br/>原始侦察或日志提取，不写入<br/>档位：低成本快速模型"]
    REVIEWER["独立评审员或验证员<br/>全新上下文；条件允许时使用不同模型家族<br/>档位：至少与风险级别匹配；高风险用最强模型"]
    SHARED[("共享资源单写锁<br/>设备、测试台、缓存或数据集<br/>同一时间恰好一个所有者")]
  end
  LEAD -->|"编写契约并分配互不重叠的单元"| WA
  LEAD --> WB
  LEAD --> WC
  LEAD --> ANALYST
  LEAD -->|"请求独立评审"| REVIEWER
  WA ---|"互不重叠文件，无重叠写入"| WB
  WB ---|"互不重叠文件，无重叠写入"| WC
  WA -->|"原始 diff 与证据"| REVIEWER
  WB --> REVIEWER
  WC --> REVIEWER
  ANALYST -->|"仅原始证据"| LEAD
  REVIEWER -->|"共识记录与裁决"| LEAD
  LEAD -->|"授予锁"| SHARED
  SHARED ---|"同一时间仅一个所有者"| WA
  ANALYST -.->|"只读，无访问权限"| SHARED
```

### 验收门禁流程

```mermaid
flowchart TD
  CAND["子 agent 执行并完成独立评审后的候选改动"] --> G1["门禁 1：状态与所有权检查<br/>git status --short；所有权互不重叠，无意外编辑"]
  G1 --> G2["门禁 2：完整 diff 评审<br/>git diff；逐行阅读每个改动文件"]
  G2 --> G3["门禁 3：独立构建、测试、lint<br/>重跑项目记录的测试命令；记录警告"]
  G3 --> G4["门禁 4：证据审计<br/>重新计算指标；用 sha256sum 验证产物身份"]
  G4 --> G5["门禁 5：功能与回归检查<br/>新行为加上此前可用的用例"]
  G5 --> G6["门禁 6：失败与回滚检查<br/>失败模式清晰且可干净回退"]
  G6 --> G7["门禁 7：评审共识<br/>每个实质问题已关闭，或标为 OPEN 或 BLOCKED"]
  G7 --> G8{"门禁 8：所有门禁通过？"}
  G8 -- "否" --> FAIL["发送确切失败证据：file:line、命令、预期结果"]
  FAIL --> REWORK["所有者在所有权范围内返工；必要时应用失败修复循环"]
  REWORK --> RERUN["从门禁 1 重新运行门禁 1-8"]
  RERUN --> G1
  G8 -- "是" --> ACCEPT["接受；仅在用户授权或属于声明任务时提交、推送或合并"]
  ACCEPT --> REPORT["最终报告：已验证、带保留条件测试过、未验证、残余风险及所用模型"]
```

### 评审共识与失败修复序列

```mermaid
sequenceDiagram
  autonumber
  participant L as 主 agent
  participant R as 独立评审员
  participant A as 作者子 agent
  participant T as 测试台或仓库

  L->>R: 分配评审，附上原始 diff、源码、证据路径、契约、验收命令
  R->>A: 具体论断：file:line、观察到的行为、日志摘录、假设
  A->>R: 先独立回应：用证据逐条同意或反驳，并说明不确定性
  alt 仍有分歧
    R->>T: 请求最小决定性检查
    A->>T: 确认相同条件与基线
    T-->>L: 原始结果与产物
  else 达成一致
    A->>R: 确认商定行动及仍未验证项
  end
  alt 达成共识
    L->>L: 记录问题、双方证据、商定行动、未验证项
    L->>T: 按记录命令重新运行验收门禁 1-8
  else 尚未解决
    L->>L: 标记为 OPEN 或 BLOCKED，绝不标为 PASS 或已修复
  end
  opt 触发失败修复循环
    L->>A: 停止堆叠编辑；发送原始前后证据及确切测试条件
    A->>R: 带证据的诊断与提议：保留、改进、回退或一个决定性检查
    R->>A: 在进行任何进一步编辑前就提议达成一致
    A->>T: 应用保留、改进或干净回退
    T-->>L: 原始测量结果
    alt 同一方向连续两轮失败
      L->>L: 更换假设或测量方式，而不是继续迭代代码
    end
    L->>L: 记录尝试内容、测量结果、拒绝原因；重新打开被推翻的项
    L->>T: 重新运行验收门禁 1-8
  end
  L->>L: 最终报告：已验证、带保留条件测试过、未验证、残余风险、所用模型
```

### 模型与成本路由决策树

```mermaid
flowchart TD
  Q["分类任务：风险 x 不确定性 x 影响范围 与成本"] --> ASK["已记录的常驻默认模型（本环境：local/deepseek-v4.1-flash-1214）；仅当尚无默认或用户覆盖时才询问一次"]
  ASK --> T1{"任务类别？"}
  T1 -- "简单文档、单行、机械性有界编辑或测试" --> L1["低成本快速子 agent"]
  T1 -- "有界实现、重构、测试、聚焦调查" --> M1["中档子 agent"]
  T1 -- "大批量只读侦察、日志提取、摘要" --> L2["低成本快速子 agent 作为只读分析员"]
  T1 -- "契约或架构设计、模糊根因、安全或并发、失败修复诊断、冲突裁决、高风险验收" --> STRONG["最强推理模型作为主 agent、评审员或验证员"]
  L1 --> V1["验证：确定性检查或主 agent 抽查"]
  M1 --> V2["验证：针对性测试加上独立评审"]
  L2 --> V3["验证：主 agent 或验证员检查原始证据"]
  STRONG --> V4["验证：全新上下文独立评审加上可复现检查"]
  V1 --> E{"升级触发条件？"}
  V2 --> E
  V3 --> E
  V4 --> E
  E -- "连续两轮失败、停滞、预算耗尽、所有权边界违规、报告不确定性、安全或广泛影响范围、评审员分歧" --> ESC["除非已预先授权，否则请用户确认更强模型/档位；用全新上下文升级；记录原因"] --> ASK
  E -- "否" --> CHEAP{"是否提议用最便宜模型做最终高风险验收？"}
  CHEAP -- "是" --> REJECT["不允许：验收负责人的能力至少匹配风险级别；不可逆或高影响范围决策需最强模型或人工"] --> ASK
  CHEAP -- "否" --> SAME{"评审员与作者是否同一模型？"}
  SAME -- "是" --> SAME2{"是否仅使用全新上下文加确定性测试？"}
  SAME2 -- "否" --> FIXREV["使用全新上下文，条件允许时使用不同模型家族"] --> REC
  SAME2 -- "是" --> LIMIT["仅可作为非唯一门禁；高风险改动绝不可作为唯一门禁"] --> REC
  SAME -- "否" --> REC["记录用户确认的模型、供应商、版本及每个角色的成本或预算"]
  REC --> BUDGET["对每个子 agent 执行 token、工具或时间上限；跟踪预算命中；绝不为节省成本牺牲验收或安全"]
```

### 分阶段检查清单与命令

#### 阶段 0：分诊与团队形态

| 检查 | 决策或行动 | 完成条件 |
|---|---|---|
| 任务是否简单？ | 一行回答、拼写错误、单一明显修复：跳过蜂群，做最小检查或修复。不确定：问独立评审员是否会改变结果。 | 交付答案并说明检查了什么。 |
| 风险、不确定性、影响范围与成本 | 评估错误改动的影响、歧义程度与可逆性。不要为低风险有界工作增加蜂群开销。 | 团队形态与模型档位已写明。 |
| 团队形态 | 小型单文件：1 个子 agent + 1 个独立功能测试员（适合时加压力测试；主 agent 可评审）。多文件：主 agent + 2-4 个负责互不重叠单元的子 agent + 独立功能测试员（适合时加压力测试）+ 评审员。高风险或共享目标：主 agent + 每个共享资源单一所有者 + 独立功能测试员（适合时加压力测试）+ 独立验证员。 | 形态与风险和规模匹配；测试员绝不是实现者；未运行压力测试需记作“未测试”。 |
| 实现共识 | 主 agent 与负责实现的子 agent 通过静态分析（源码/diff/类型检查，不靠猜测）解决分歧，并在修改实现前达成共识；未解决项保持 OPEN/BLOCKED。 | 实现前已记录共识。 |
| 各角色模型档位 | 按下文路由表选择档位；可用时使用按任务模型覆盖或派生选项。 | 每个角色都有分配档位，且评审员至少匹配风险级别。 |

#### 阶段 1：契约、拆分与所有权

| 方面 | 必需细节 | 检查 |
|---|---|---|
| 目标 | 一段话说明结果 | 与用户请求一致 |
| 非目标 | 明确排除项，例如只读、不提交、不推送、不碰其他文件 | 防止范围蔓延 |
| 接口 | 共享名称、格式、签名、文件位置 | 若各单元互相依赖，则在并行工作前冻结 |
| 所有权 | 每个子 agent 的文件与资源；每个子 agent 禁止的文件与操作 | 所有权按文件或资源划分，绝不按主题；无重叠 |
| 验收标准 | 确切命令、预期输出、阈值 | 评审员可独立重跑 |
| 停止条件与回滚 | 失败时何时停止；确切回退方式 | 编辑开始前即可回退 |
| 预算 | 每个子 agent 的工具调用上限或时间盒 | 上限已说明并跟踪 |
| 报告格式 | 必需最终消息及已验证/未验证区分 | 在委派包中说明 |
| 拆分单元 | 可独立验证的单元，每个单元有一行交付物及必须通过的检查 | 每个单元可单独失败或通过 |
| 隔离模式 | worktree 或分支、目录树副本，或严格互不重叠文件的共享工作区 | 每个单元都说明模式 |
| 只读角色 | 明确告知分析员：只读，不得修改任何文件 | 不应有写访问 |
| 依赖 | 安排单元顺序，或冻结双方同意的接口 | 依赖单元不会基于变动中的接口启动 |
| 共享资源 | 设备、测试台、控制通道、构建缓存、数据集：同一时间恰好一个所有者；其他人只读、无访问 | 已记录单写锁 |
| 过期任务 | 新一轮前关闭过时的待处理与进行中任务；确认领取的是新任务而非旧排队任务；如有疑问，停止并重新派生 | 仅当前任务保持活动 |
| 昂贵操作预算 | `expensiveOps` 预算（如 `build: max 1`、`flash: max 1`）、`preBuildChecks` 离线验证清单、`stopCondition`；首次构建前设计已冻结并获计划批准；超预算需用户明确批准 | 每次批准设计最多一次昂贵周期；先离线验证后构建 |
| 交接卫生 | 同一目录树/设备仅一个活跃写者；交接前停止/挂起旧 worker 并用 `ps` 确认无残留构建进程 | 无并行或过期 worker；无运行中构建 |
| 首次运行/首次启动 | 默认值视为过渡性；依赖配置的行为响应后续配置变更；分别验证设置前与设置后状态 | 两种状态均有实测证据 |

#### 阶段 2：委派包与监控

每个委派任务文本按顺序包含以下 8 个字段：

| # | 委派包字段 | 需包含的细节 |
|---|---|---|
| 1 | 目标与非目标 | 一段简短说明；明确排除项与禁止操作 |
| 2 | 拥有文件与禁止文件/操作 | 确切文件路径与资源；不得触碰的内容 |
| 3 | 先读参考资料 | 确切文件、日志、规范或命令，避免子 agent 重新摸索上下文 |
| 4 | 环境、模型与工具假设 | 运行时、版本、工具可用性、分配的模型或档位 |
| 5 | 交付物 | 预期的确切文件位置或产物 |
| 6 | 验证命令 | 预期结果、通过阈值，以及失败时的确切停止条件与 `stopCondition` |
| 7 | 预算与停止规则 | 最大工具调用次数或时间盒；达到后停止调查并报告已知情况；昂贵操作列出 `expensiveOps`（如 `build: max 1`、`flash: max 1`）并先列 `preBuildChecks` 离线验证；超预算需用户批准 |
| 8 | 最终消息上限 | 简短上限，例如 200 词以内，附文件位置及已验证/未验证区分 |

派生后检查与停滞处理：

| 步骤 | 行动 | 证据或规则 |
|---|---|---|
| 激活 | 确认任务已分配且实际处于活动状态 | 任务状态与子 agent 确认 |
| 进展 | 观察持续进展，而不只看初始确认 | 最近活动或部分产物 |
| 等待长命令时停滞 | 继续等待 | 命令仍在运行 |
| 数分钟无活动 | 提醒其汇报并结束 | 已发送消息 |
| 仍然卡住 | 停止并用更聚焦的任务重新派生；保留部分产物作为证据 | 新任务引用保留的产物 |
| 交付 | 先验证交付文件确实存在，再信任文本摘要 | 文件存在且与声称路径一致 |

#### 阶段 3：执行与可靠性规则

| 规则 | 做法 | 检查或命令 |
|---|---|---|
| 先调查 | 修改前阅读相关源码、日志或文档 | 引用源码或日志 |
| 复现基线 | 记录当前或失败行为；冻结输入、产物、版本 | 基线输出随版本或提交保存 |
| 证据先于结论 | 只有你或评审员可重跑的命令才算已验证 | 其余全部标为未验证 |
| 一次一个变量 | 只改一个因素，其余保持不变 | 对照运行或前后比较 |
| 小而可回退的步骤 | 优先复制、git 分支、stash 或补丁；行动前知道如何撤销 | 已评审 `git status --short`、`git diff` |
| 精准编辑 | 使用唯一上下文进行定向编辑；绝不用脚本批量重写 | diff 只显示预期改动 |
| 保留现有行为 | 保持无关行为、注释和既有修复不变 | 阅读完整 `git diff`，而不只看新增行 |
| 首个新失败即停止 | 遇意外错误或污染时停止运行或构建；保存证据 | 已保存证据文件；已报告失败 |
| 不隐藏失败 | 绝不省略失败命令、警告或未运行步骤；不做宽泛输出过滤 | 报告列出每条命令与结果 |
| 有界读取 | 分块检查大日志；限制循环与分配 | 分块读取或有界输出 |
| 输出不含密钥 | 凭据、账号标识和私有位置不得出现在代码、日志、报告中 | 报告前对输出 grep 密钥 |
| 语言 | 与用户语言一致；代码、注释和提交文档保持仓库语言 | 遵循仓库约定 |
| 设计冻结与离线优先 | 首次构建/烧录前冻结设计并等待计划批准；先跑 `preBuildChecks`（单元测试、自检矩阵、`bash -n`、`systemd-analyze verify`）；绝不因小改重复构建或烧录；失败回到离线验证并汇报；超 `expensiveOps` 预算需用户批准；构建前检查打包耦合（版本升级、预构建依赖、全量重编触发） | 每次批准设计最多一次昂贵周期；超预算先获批准 |
| 单写者与交接卫生 | 同一目录树/设备仅一个活跃写者；交接前停止/挂起旧 worker 并用 `ps` 确认无残留构建进程；`staleWorkerGuard` 在 strict 模式阻止存在未被本次调用点名的空闲在线 worker | 无残留构建进程或旧 worker |
| 首次运行/首次启动 | 首次默认值视为过渡性；让依赖配置的行为响应后续配置变更；分别测试设置前和设置后状态 | 两种状态均实测并记录 |

#### 阶段 4：独立评审与共识

| 步骤 | 要求 | 失败条件 |
|---|---|---|
| 原始材料 | 评审员读取原始 diff、源码和证据，而不只看子 agent 摘要；若只有摘要，不接受 | 仅基于文字的评审 |
| 实现共识 | 主 agent 与负责实现的子 agent 通过静态分析（源码/diff/类型检查，不靠猜测）讨论分歧，并在修改实现前达成共识；未解决项标记为 OPEN/BLOCKED | 带着未解决分歧或猜测开始实现 |
| 独立功能测试员（适合时加压力测试） | 独立子 agent（全新上下文，非实现者）运行客观的功能测试，并在适合时运行压力测试；不修改代码，只报告实测结果/证据（命令、原始输出、通过/失败、限制）。若压力测试不适合或未运行，记录“未测试”；绝不编造压力测试结果 | 测试员就是实现者、只报告没有原始测量的结论，或编造压力测试结果 |
| 回归保护 | 运行现有/回归测试及此前可用用例；任何回归都会阻止验收并要求干净回退 | 忽略回归或带回归验收 |
| 具体论断 | 评审员提出可测试的论断，带 file:line、观察到的行为、日志摘录和假设 | 模糊意见 |
| 作者回应 | 作者先独立回应：用证据逐条同意或反驳；说明不确定性；可质疑评审员 | 作者仅顺从或无证据同意 |
| 最小决定性检查 | 若仍有分歧，运行最小决定性检查，而不是按级别裁决 | 通过权威解决争议 |
| 共识记录 | 记录问题、双方证据、商定行动、仍未验证项 | 未记录即关闭项 |
| 未解决项 | 标记为 OPEN 或 BLOCKED，绝不标为 PASS 或已修复 | 未解决项被标为通过 |
| 验证员独立性 | 独立验证员按记录命令重跑测试并检查产物：`sha256sum <artifact>`、mtime、大小、内容 | 验证员信任子 agent 输出 |
| 无效评审 | 拒绝只说看起来不错、忽略 diff、接受未运行测试或无证据驳回论断的评审；重做评审 | 接受无效评审 |
| 项状态 | 将每一项分类为已验证、带明确保留条件测试过、未验证 | 将带保留条件项合并为已验证 |

#### 阶段 5：验收门禁 1-8（工作流策略）

按顺序运行；绝不因为子 agent 说通过就跳过。这些门禁是主 agent 检查的工作流
指令，不是自动强制执行的检查。任一门禁失败，把确切失败证据
（`file:line`、命令、预期结果）发给所有者，返工，并从门禁 1 重新运行。

| 门禁 | 目的 | 命令或检查 | 通过条件 |
|---|---|---|---|
| 1 | 状态与所有权 | `git status --short`；列出每个已修改和未跟踪文件 | 仅改动拥有文件；所有权互不重叠；无意外编辑 |
| 2 | 完整 diff 评审 | `git diff`；阅读每个改动的源码、脚本或配置文件 | 无回归、无残留调试代码、无未验证假设；保留既有修复 |
| 3 | 独立构建、测试、lint | 项目记录的测试/构建/lint 命令，例如 `<project test command>`；脚本/配置语法检查 | 0 错误；警告符合项目策略；遵守错误策略 |
| 4 | 证据审计 | 重新计算关键指标；`sha256sum <artifact>`；检查 mtime 与大小 | 产物身份与原始数据一致，而非子 agent 文字描述 |
| 5 | 功能、回归与适合时的压力测试 | 独立的全新上下文测试员运行功能测试，并在适合时运行压力测试；重跑现有/回归测试及此前可用用例 | 功能结果已实测并报告；仅在适合时实测压力结果，否则记作“未测试”；新行为通过且旧用例仍通过；任何回归阻止验收 |
| 6 | 失败与回滚 | 触发或检查失败模式；确认干净回退 | 失败清晰暴露；改动可干净回退 |
| 7 | 评审共识 | 检查每个实质评审点 | 每个点已关闭，或明确标为 OPEN 或 BLOCKED |
| 8 | 验收 | 确认共识及门禁 1-7 通过；主 agent 仅在获授权或属于声明任务时提交、推送或合并 | 已接受且遵守授权；仅在共识与全部门禁通过后提交 |

#### 阶段 6：失败修复与分歧循环

| 步骤 | 行动 | 规则 |
|---|---|---|
| 1 | 停止堆叠编辑 | 不要在失败改动上再叠加另一个推测性改动 |
| 2 | 交还原始证据 | 把原始前后证据及确切测试条件发给作者 | 不要转述结果 |
| 3 | 作者诊断 | 作者用证据诊断，并提出保留、改进、回退或一个决定性检查 | 双方在再次编辑前达成一致 |
| 4 | 应用商定行动 | 保留、改进或干净回退 | 主 agent 不得静默回退或绕过打补丁 |
| 5 | 同一方向连续两轮失败 | 更换假设或测量方式；不要在代码中盲目迭代 | 方向或指标发生改变 |
| 6 | 回退或标记为实验性 | 记录尝试内容、测量结果及拒绝原因 | 失败尝试保留在日志或报告中 |
| 7 | 重新打开已关闭项 | 新数据推翻先前结论时即重新打开 | 明确撤回先前结论 |

抖动复盘：出现下列任一信号时停止并修复流程——同一产物在未获批准设计变更时
被重建超过一次、版本或配置值反复翻转、构建被中途杀死、并行或过期 worker 触碰
同一目录树或设备、行为依赖只在启动时读取的配置。先记录原因与流程修复（预算、
设计冻结、离线检查、旧 worker 清理、响应式配置），再继续。

#### 阶段 7：模型与成本路由

| 任务类别 | 档位 | 典型角色 | 验证要求 |
|---|---|---|---|
| 简单文档、单行、机械性有界编辑或测试 | 低成本快速子 agent | 批量执行 | 确定性检查或主 agent 抽查 |
| 有界实现、重构、测试、聚焦调查 | 中档子 agent | 实现子 agent | 针对性测试加上独立评审 |
| 契约或架构设计、模糊根因、安全或并发、失败修复诊断、冲突裁决、高风险验收 | 最强推理模型 | 主 agent、评审员或验证员 | 全新上下文独立评审加上可复现检查 |
| 大批量只读侦察、日志提取、摘要 | 低成本快速子 agent | 只读分析员 | 主 agent 或验证员验证原始证据 |

| 原则 | 必需行为 |
|---|---|
| 强设计、低成本执行 | 一旦子任务定义清晰且可独立检查，强设计可由更便宜的子 agent 执行。 |
| 最终验收 | 最便宜模型绝不负责高风险工作的最终验收；验收负责人的能力至少匹配风险级别；不可逆或高影响范围决策需最强模型或人工。 |
| 评审员独立性 | 全新上下文；条件允许时使用与子 agent 不同的模型或家族；同模型评审仅在全新上下文加确定性测试下可用，且绝不可作为高风险改动的唯一门禁。 |
| 模型与任务匹配 | 委派前确认所选模型支持所需工具调用、上下文大小和代码推理。 |
| 常驻默认模型（只问一次） | 只记录一次用户的常驻默认模型（本环境为 `local/deepseek-v4.1-flash-1214`），之后复用于子 agent、评审员、重新派生与升级，不要每个任务重复询问。仅在尚无默认模型、用户为某任务明确覆盖或默认模型不可用时才询问。在委派包与报告中记录实际模型；绝不静默替换。 |
| 按任务选择 | 用户确认后，如支持则使用按任务模型覆盖或派生模型选项；否则按会话/角色选择并说明每个子 agent 与评审员实际运行的模型。 |
| 记录路由 | 在报告及任何依赖该输出的 AI 报告中，为每个角色说明供应商、模型与版本（已知时附成本或预算）。 |
| 升级触发条件 | 连续两轮失败、停滞、预算耗尽、所有权边界违规、报告不确定性、安全或广泛影响范围，或评审员分歧：请用户确认更强模型/档位，然后用全新上下文升级，而不是重试同一个便宜模型（除非已预先授权模型变更策略）。 |
| 预算上限 | 给每个子 agent 设定 token、工具或时间上限；跟踪预算命中并在达到上限时停止；把强模型留给契约、高风险评审、困难失败和决定性 A/B 检查；批量工作交给便宜模型。 |
| 不做不安全节省 | 绝不为了节省成本而牺牲验收正确性或安全门禁。 |

#### 阶段 8：可选外部副作用

| 保障 | 必需行动 | 停止条件 |
|---|---|---|
| 明确批准 | 行动前获得用户对该确切外部操作的批准 | 无批准：停止并询问 |
| 目标与状态 | 行动前确定确切目标与当前状态；行动后验证状态 | 有歧义或意外状态：停止并报告，不要盲目重试 |
| 单一已授权目标 | 一次只操作一个已授权目标；不批量调用；不猜测 | 多目标或猜测：不继续 |
| 凭据 | 凭据与账号配置保持在仓库、日志和技能之外；只通过环境变量或外部密钥存储引用 | 密钥将进入输出：脱敏并停止 |

#### 阶段 9：诊断与证据命令

可适配到项目的通用命令（占位符使用尖括号，且不含项目特定或
个人路径）：

| 需求 | 通用命令 | 预期证据 |
|---|---|---|
| 工作区状态 | `git status --short` | 仅拥有文件被修改或未跟踪 |
| 完整改动评审 | `git diff`；`git diff --stat` 查看概览 | 已逐行评审 |
| 基线与版本 | 改动前记录提交、版本及输入/输出身份 | 冻结的比较基线 |
| 产物身份 | `sha256sum <artifact>` | 与原始数据记录的校验和一致 |
| 项目验证 | `<project test command>`（项目记录的构建、测试、lint 或语法检查） | 0 错误；警告符合策略 |
| 日志检查 | 用行范围或有界分页大小分块读取大日志 | 带位置的原始摘录，不循环读取全日志 |
| diff 卫生 | 提交前用 `git diff --check` 检查空白错误 | 干净退出，无空白问题 |

### 最终报告与交接模板

每个被接受的任务都以简短报告收尾，区分已证明与未证明的内容。使用此模板：

```text
Scope: <goal and boundaries>
Changed or created files: <exact locations>
Checks rerun: <command -> result, and who ran each>
Evidence locations: <raw logs, artifacts, measured values>
Verified: <items with reproducible proof>
Tested with caveat: <items run with stated limits or conditions>
Unverified: <items not run, assumptions, limits>
Residual risks: <known risks and rollback method>
Review: <issue -> lead evidence -> author response -> verdict>
Models used: <role -> provider/model/version, cost or budget when known>
External actions: <approved target, before/after state, or not applicable>
```

| 报告状态 | 含义 | 必需措辞 |
|---|---|---|
| 已验证 | 可重跑命令或已检查产物证明该项 | 包含命令、结果与证据位置 |
| 带保留条件测试过 | 在所述条件与限制下运行过 | 明确说明保留条件与受影响范围 |
| 未验证 | 未运行、假设或受阻 | 列在未验证项下并说明原因 |

该工作流不保证：

- 通过评审和测试不能证明不存在任何缺陷；它们按覆盖程度降低风险。
- 门禁扩展不是沙盒。在 strict 模式下，它会始终阻止主 agent 的
  `edit`/`write`，并在当前用户轮次尚无成功委派前阻止 `bash`/`codemode`，
  同时强制 `swarm_plan` 分诊与计划预览的用户反馈等待、以及 `team_done` 前的
  `swarm_review` 接受评审。严格 teams 模式还要求以 `planRequired:true` 派生
  worker，且 `delegate`/`task_assign` 只接受已注册的显式 assignee；但配套插件
  只强制每个 worker 的初始计划模式，后续计划外/有后果的操作依赖任务指令、
  worker 与主 agent 的消息/审阅和 `swarm_review`，并非逐项强制的沙盒，因为
  worker 不会加载此扩展。扩展只能拦截其注册的工具调用；成功委派后 `bash`
  可用于验证，外部写入、脚本及其他工具仍不受覆盖，因此它是工作流强制约束，
  不是机械强制执行，也不保证计划/评审语义正确或证据真实完整。
- 共识与门禁规则是指令，不是机械证明的合规；主 agent 仍需亲自评审证据并重跑检查。
- 压力测试只有在适合且实际运行时才是独立的；不适合或省略时应报告“未测试”，
  不得编造结果。
- 任何未明确运行的检查都是未验证；不要从子 agent 摘要或相关测试推断。
- 关于环境、版本或工具的假设必须明确说明，不得静默假设。
- 工作流是可选的；若配套蜂群插件不可用，用单 agent 加独立评审员/验证员
  执行相同阶段，并在报告中说明该限制。

## 仓库结构

```text
.
├── package.json                              # Pi package manifest
├── install.sh                                # one-click installer
├── extensions/swarm-workflow.ts              # always-on swarm gate extension
├── tests/swarm-workflow.test.mjs             # extension tests (node --test)
├── skills/reliable-swarm-workflow/SKILL.md   # the skill (English)
├── docs/workflow.html                        # standalone visual guide
├── README.md
├── README.zh-CN.md
├── LICENSE
└── .gitignore
```

## 安装

要求：

- 可用的 [Pi](https://pi.dev) 安装。
- `pi` 必须能在 shell 中运行。用 `command -v pi` 和
  `pi --version` 验证。

如果找不到 `pi`，请检查常见安装位置，例如
`$HOME/.npm-global/bin/pi` 和 `$HOME/.local/bin/pi`，然后把该目录加入
`PATH`（使用 `$HOME` 的通用示例）：

```sh
export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:$PATH"
```

在 macOS 上使用 Homebrew 时，`/opt/homebrew/bin` 和 `/usr/local/bin` 也是常见
位置。更新 `PATH` 后，重新检查 `command -v pi` 和 `pi --version`。

### 推荐：一条命令安装

这是主要安装路径。先下载脚本再运行（避免 `curl ... | sh` 管道用 0 退出码
掩盖获取失败）：

```sh
curl -fsSL https://raw.githubusercontent.com/super617/pi-develop-skill/main/install.sh -o /tmp/pi-develop-skill-install.sh && sh /tmp/pi-develop-skill-install.sh
```

`install.sh` 会分别安装两个 Pi 包：

1. 工作流包 `git:github.com/super617/pi-develop-skill`；
2. 配套插件 `npm:@tmustier/pi-agent-teams`（仅在尚未安装时默认使用
   `@0.5.5` 版本）。

如果配套插件已单独安装，脚本会保留现有安装，避免重复添加；已有版本可能不同于
`0.5.5`，不会升级或强制改成 `0.5.5`。如果尚未安装，脚本默认安装
`npm:@tmustier/pi-agent-teams@0.5.5`。脚本不需要 `sudo`，不打印凭据，
可安全重复运行，并在结束时打印 `pi list`。
`pi install` 会把包声明写入 `~/.pi/agent/settings.json`。

某些网络会屏蔽 `raw.githubusercontent.com`（例如通过 DNS sinkhole）。
如果下载失败，请手动运行两条包安装命令：

```sh
pi install git:github.com/super617/pi-develop-skill
pi install npm:@tmustier/pi-agent-teams
pi list
```

直接运行 `pi install git:github.com/super617/pi-develop-skill` 只会安装工作流包，
不会自动安装配套插件。原有的单独安装命令
`pi install npm:@tmustier/pi-agent-teams` 仍然受支持。

### AI agent 一键安装

当用户给出 GitHub URL `https://github.com/super617/pi-develop-skill`
并要求安装时：

1. 运行一条命令安装（先下载脚本，再运行）：

   ```sh
   curl -fsSL https://raw.githubusercontent.com/super617/pi-develop-skill/main/install.sh -o /tmp/pi-develop-skill-install.sh && sh /tmp/pi-develop-skill-install.sh
   ```

2. 如果 raw 下载失败，手动运行两个包安装命令：
   `pi install git:github.com/super617/pi-develop-skill` 和
   `pi install npm:@tmustier/pi-agent-teams`。
3. 如果找不到 `pi`，请在上文常见路径中查找并加入 `PATH`，或运行已下载的
   `install.sh`（它会检查常见位置并给出明确错误；不要使用 `sudo`）。
4. 用 `pi list` 验证工作流包与 `@tmustier/pi-agent-teams` 都出现在列表中。
   告知用户打开新的 Pi 会话（或运行 `/reload`），检查 `/swarm-gate` 状态，
   并验证 `/team id`、`/swarm` 和 `teams` 工具。
5. 不要声称 `pi install git:...` 会自动安装配套插件；该插件是单独的 Pi 包。
   如果保留了已有的单独插件安装，不要再重复添加，也不要声称脚本安装或强制
   使用了 `0.5.5` 版本。

注意：修订后的双包安装器为预发布版本，尚未在 macOS 上做冒烟测试。

### 安装脚本细节与本地测试

脚本会在 `PATH` 或常见位置查找 `pi`
（`$HOME/.npm-global/bin/pi`、`$HOME/.local/bin/pi`、`/opt/homebrew/bin/pi`、
`/usr/local/bin/pi`）。设置 `PI_BIN=/path/to/pi` 可覆盖。测试本地检出时，可用
环境变量覆盖工作流包来源：

```sh
PI_DEVELOP_SKILL_SOURCE=/path/to/pi-develop-skill \
sh install.sh
```

## 配套蜂群插件

该工作流适用于任何 agent 或多 agent 配置。对于 Pi，配套插件
[`@tmustier/pi-agent-teams`](https://github.com/tmustier/pi-agent-teams)
是独立的 Pi 包；本包清单不会把它声明为依赖，也不固定其版本。一条命令安装器
会在尚未安装时把它与工作流包分别安装，默认使用
`npm:@tmustier/pi-agent-teams@0.5.5`；也可单独运行
`pi install npm:@tmustier/pi-agent-teams` 安装。已有的单独安装会被原样保留
（版本可能不同），不会重复添加或升级。它提供示例所使用的运行时原语：

- 带状态与依赖关系的共享任务列表；
- 队友会话、直接消息、广播及优雅的生命周期控制；
- 用于 agent 驱动委派的 `teams` 工具与 `/swarm` 命令；
- 可选的 git worktree 与会话分支，用于隔离队友。

此前的包安装流程已在 Linux 和 macOS arm64 上验证过（Pi 0.73.1 与来自 npm 的
插件 0.5.6）。修订后的双包安装器为预发布版本，尚未在 macOS 上做冒烟测试。

在 Pi 会话中验证插件：

- `/team id` 打印当前团队信息，确认插件已加载；
- `/swarm`（可选 `/swarm <task>`）启动协调团队；
- agent 可调用 `teams` 工具来委派与管理任务。

如果包管理器无法获取或加载 `@tmustier/pi-agent-teams`，保留该技能，
改用单 agent 加独立评审员/验证员；并在交接报告中说明该限制。

## 常驻蜂群门禁扩展

本包内置 `extensions/swarm-workflow.ts`，这是一个常驻 Pi 扩展，
它把蜂群工作流规则注入系统提示，无需依赖技能自动触发。它是工具调用门禁与提醒，
不是沙盒，也不是合规性的机械证明。

- `strict`（默认）：在整个任务期间阻止主 agent 的 `edit`/`write` 工具调用，
  而不仅是委派前。它还统计实质性执行（`bash`/`codemode`/`ctx_execute`/
  `ctx_batch`）：在当前用户轮次首次通过 `teams` 成功 `delegate`/`task_assign`
  前最多允许 `preDelegateBudget` 次调用（默认 3；设为 `0` 恢复立即阻止），之后
  阻止更多实质性调用，要求主 agent 委派或向用户说明。主 agent 以协调为主而非
  自己实现，并在里程碑处汇报进度（已验证 / 未验证 / 下一步）。委派前必须先调用
  `swarm_plan`，提供必需的严重度分诊（`trivial`/`small`/`medium`/`large`）、
  分诊依据 `triageRationale`、复述的任务摘要 `taskSummary`、目标、步骤和验收项；
  计划仅作信息记录。当前范围内的常规调查、可逆编辑、测试、计划/进度更新、委派及
  范围内重新规划都无需额外用户批准回合。人类、排队和扩展/合成消息绝不会被解析为
  授权，也不会重置已记录的计划/委派/评审状态；`/swarm-approve` 仅说明策略，不授予
  任何授权。窄策略只在用户尚未明确授权时询问以下三类：commit/push/PR、可能造成
  板卡不可恢复风险或需要人工物理干预、显然的新范围；请求中已写明的授权应直接遵守。
  扩展不使用正则或命令分类器拦截 commit/push、`sudo`、远程或设备命令；它是工作流
  提醒，不是沙盒、安全边界或用户意图证明。严格 teams 模式还强制每个
  worker 都必须以 `planRequired:true`
  派生：缺少该参数的 `member_spawn` 会被阻止，且 `delegate`/`task_assign`
  只有在每个任务都有已通过 plan-required 模式派生的显式 assignee 时才放行
  （不允许 `delegate` 自动补派生）。worker 在计划获批前保持只读：主 agent 必须
  审阅每个 worker 的 `plan_approval_request`，调用 `plan_approve` 或
  `plan_reject` 直到达成共识；可用 `team_message` 澄清计划，并在任务包中列出
  允许范围以及需经主 agent 同意的计划外/有后果副作用操作。成功委派后允许
  `bash` 用于验证，但 `edit`/`write` 始终阻止；`teams` 的 `team_done` 会被阻止，
  直到通过 `swarm_review` 以 `accept` 判定记录主 agent 对子 agent 反馈、具体
  证据和理由的评审。它仍不是沙盒：委派后 `bash` 仍可写文件，外部写入不受覆盖，
  所以主 agent 必须遵守策略。配套插件只强制每个 worker 的初始计划模式，后续
  计划外/有后果的操作依赖任务指令、`team_message`/主 agent 审阅与
  `swarm_review`，并非逐项强制的沙盒，因为 worker 不会加载此扩展。若编辑后未
  跟随成功的 `bash` 检查，它还会发出提示性提醒；若委派后没有已接受的评审，
  结束前会发出评审提醒；任务结束时若仍有 teammate 在线或有 in_progress 任务，
  会发出关闭团队的提醒（所有 worker 离线、仅剩 pending 陈旧任务时不强制回合）。
  这些是工作流强制约束，不是对计划、反馈或评审语义正确性的保证。
  观测性工具 `swarm_progress` 接受结构化的 `verified`/`unverified` 字符串列表、
  `nextStep`，以及可选 `summary`/`taskId`（`additionalProperties:false`）。同一
  范围的执行进展应使用它而非重新规划；它并发安全，不会修改计划、授权、委派、
  评审、进度计数或门禁，也不会批准任何操作。计划变更仅以 `planChanged` 信息报告，
  不会形成笼统的批准等待；不保证模型一定遵守提示。
- `warn`：从不阻止，仍跟踪委派/编辑状态并发出提醒。
- `off`：禁用提示段及所有门禁行为。

在达到可配置数量的非 `teams` 工具调用后（默认 10 次），扩展会排队一条
提示性重新锚定提醒，要求按用户请求重新评估剩余工作、更新计划/任务列表，
并委派下一步实现，而不是以主 agent 身份直接编辑。可通过
`PI_SWARM_REANCHOR_INTERVAL` 或 `<agentDir>/swarm-workflow.json` 中的
`reanchorInterval` 设置间隔。

实质性调用也按用户轮次计数（新用户轮次和成功委派后清零）。达到
`progressInterval`（默认 10）时注入简洁的进度汇报提醒；再允许
`progressGrace`（默认 3）次调用后，交互式 strict 模式会硬阻止下一次实质性调用并
挂起进度闩锁，同一 assistant 并行批次内其余实质性兄弟调用也会被阻止；该闩锁仅在
assistant 发送含进度文本的消息、成功委派或人类用户回合时清除并清零计数，下一里程碑
会重新生效且无需等待新用户回合即可继续。将 `PI_SWARM_PROGRESS_INTERVAL` /
`progressInterval` 设为 `0` 可禁用，`PI_SWARM_PROGRESS_GRACE` / `progressGrace`
可调节宽限次数。单人/Multica 和 warn 模式只提醒、不硬阻止。

`swarm_plan` 还支持可选字段 `stopCondition`、`expensiveOps`（字符串或字符串
数组，例如 `build: max 1`、`flash: max 1`）与 `preBuildChecks`（字符串或字符串
数组）；这些字段会显示在计划预览/详情中，并为向后兼容保持可选。交互式与单人
模式的提示词新增以下规则：昂贵/有副作用的操作需声明预算（`expensiveOps`）与
`preBuildChecks`，首次构建前冻结设计并等待计划批准；先做离线验证（单元测试、
自检矩阵、`bash -n`、`systemd-analyze verify`），绝不因小改动反复重编/重烧；
构建或验证失败时回到离线验证并汇报；超出预算需用户明确批准；构建前检查打包
耦合（版本升级、预构建依赖、全量重编触发条件）。同一目录树/设备同时只有一个
活跃写者；交接前停止/挂起旧 worker 并确认没有残留构建进程。首次运行/首次启动
默认值是过渡性的：让依赖配置的行为响应之后的配置变更，并分别验证设置前与
设置后状态。达到 `stopCondition` 或预算耗尽即停止，并报告已验证/未验证项。

`staleWorkerGuard`（布尔值，默认 `true`；环境变量
`PI_SWARM_STALE_WORKER_GUARD` 设为 `0`/`false`/`off` 禁用，设为
`1`/`true`/`on` 启用；JSON 键 `staleWorkerGuard`；显示在 `/swarm-gate` 状态中）：
strict 模式下，在 `teams` 的 `delegate`/`task_assign`/`member_spawn` 调用时，
若当前会话团队存在在线、没有 `in_progress` 任务且未被本次调用点名的 worker，
则阻止该调用，在消息中列出这些 worker 并要求先用
`member_shutdown`/`member_kill`/`team_done` 清理；点名空闲 worker 的调用允许；
已有 `in_progress` 任务的 worker（并行工作）允许；可通过环境变量或 JSON 文件
禁用；warn 模式只通知、不阻止。

在即将结束本轮前，扩展还会读取 `<agentDir>/teams/<sessionId>` 中的当前
会话团队状态。如果仍有 teammate 在线，或存在 in_progress 任务，
会追加一条提醒，要求核对 `member_status` 并用 `teams({action:"team_done"})`
关闭团队（仅需强行越过 in-progress 任务时使用 `all:true`），避免主 agent
在子 agent 仍存活时结束；`/team cleanup` 只用于删除团队目录或 worktree。

使用 `/swarm-gate`（查看状态）或
`/swarm-gate strict|warn|off` 更改会话模式。配置优先级从高到低为：
会话命令 >
环境变量（`PI_SWARM_GATE_MODE`、`PI_SWARM_DEFAULT_MODEL`、
`PI_SWARM_REANCHOR_INTERVAL`、`PI_SWARM_PRE_DELEGATE_BUDGET`、
`PI_SWARM_PROGRESS_INTERVAL`、`PI_SWARM_PROGRESS_GRACE`、
`PI_SWARM_STALE_WORKER_GUARD`）> 可选 JSON 文件
`<agentDir>/swarm-workflow.json`（`mode`、`defaultModel`、`reanchorInterval`、
`preDelegateBudget`、`progressInterval`、`progressGrace`、`staleWorkerGuard`）>
默认值（`strict`，无默认模型，10 次调用重新锚定间隔，委派前预算 3 次，
进度间隔 10 次并宽限 3 次，`staleWorkerGuard` 为 `true`）。`<agentDir>`
默认为 `~/.pi/agent`，并遵循 `PI_CODING_AGENT_DIR`。该扩展文件只导入宿主
类型和 Node 内置模块。配套插件是独立的 Pi 包，由 `install.sh` 或
`pi install npm:@tmustier/pi-agent-teams` 安装；测试通过 `npm test`
（`node --test`）运行。

### Multica 单人模式

当会话看起来是 Multica 工作区 agent —— 设置了 `MULTICA_TASK_ID`、
`MULTICA_AGENT_ID`、`MULTICA_CLI_PATH` 或 `MULTICA_TASK_ENV_FILE`，运行目录
存在 `.multica/daemon_task_context.json`，工作目录 `AGENTS.md` 含
`MULTICA-RUNTIME`，或提示词匹配 `local coding agent for a Multica workspace`
—— 且 `teams` 工具不可用时，`strict` 模式会切换为单人模式，而不是直接
卡死：

- 提示段改为单人版本：不使用子 agent，规划后自己执行工作，用真实命令验证，
报告已验证与未验证项，不要仅为满足流程而创建子 issue。
- 注册 `swarm_plan` 与 `swarm_review` 工具。`swarm_plan` 要求 `severity`
（`trivial`/`small`/`medium`/`large`）、`triageRationale`、`taskSummary`、
`goal`、`steps`、`acceptance`（可选 `nonGoals`、`stopCondition`、`expensiveOps`、
`preBuildChecks`）。在 strict 模式下，规划前允许
`read` 以及只读 Multica issue 查询 bash（`multica issue get|comment list|
children|runs|run-messages|timeline|list`，含 `$MULTICA_CLI_PATH`）；
`edit`/`write`/`codemode` 和其他 bash 会被阻止并给出 `call swarm_plan first`
原因。有效的 `swarm_plan` 调用会解锁当前轮次；无效调用不解锁，新的用户轮次会
重新上锁。单人模式仍以规划优先，但不需要等待计划预览的用户反馈轮次。
- 当 `teams` 可用或不在 Multica 中时，原有 strict 提示和门禁保持不变。
`warn` 和 `off` 模式不变。

## 使用技能

请 Pi 使用该技能，或描述多文件/任务拆分/评审/已验证
交接需求并让路由自动选中。示例提示：

```text
Use reliable-swarm-workflow to plan and split this multi-file refactor, then
delegate to workers with disjoint ownership and verify before accepting.
```

```text
Follow reliable-swarm-workflow for this regression: freeze a baseline, isolate
one variable at a time, review independently, and report verified vs unverified.
```

## Agent 指令示例

粘贴到新的 Pi 会话中（确保 `pi` 可运行；若找不到，请先检查
上文的 PATH 位置）：

> 从 https://github.com/super617/pi-develop-skill 安装 Pi 包，
> 并进行验证。

遵循该指令的 agent 应：

1. 运行一条命令安装：

   ```sh
   curl -fsSL https://raw.githubusercontent.com/super617/pi-develop-skill/main/install.sh -o /tmp/pi-develop-skill-install.sh && sh /tmp/pi-develop-skill-install.sh
   ```

   如果 raw 下载失败，手动运行两个包安装命令：
   `pi install git:github.com/super617/pi-develop-skill` 和
   `pi install npm:@tmustier/pi-agent-teams`。

2. 确认工作流包和 `@tmustier/pi-agent-teams` 都出现在 `pi list` 输出中，
   且技能文件安装在 Pi agent 目录下。配套插件是独立的 Pi 包；直接运行
   `pi install git:...` 不会自动安装它。
3. 在 Pi 会话中验证包已加载：agent 可调用 `teams` 工具，
   `/swarm` 可用，且 `/swarm-gate` 可报告状态。安装后请打开新会话（或运行 `/reload`）。
4. 如果插件无法安装或不可用，说明该限制，
   并使用上文记录的单 agent + 独立评审员回退方案。

如果 `pi` 不在 `PATH` 中，先加入常见位置（例如
`export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:$PATH"`），并用
`command -v pi` 和 `pi --version` 验证。

## 可视化指南

在浏览器中打开 [docs/workflow.html](docs/workflow.html)，查看独立、
自包含的工作流可视化走查。它没有外部资源。
也可在 GitHub 上浏览：
`https://github.com/super617/pi-develop-skill/blob/main/docs/workflow.html`。

## 许可证

MIT —— 见 [LICENSE](LICENSE)。

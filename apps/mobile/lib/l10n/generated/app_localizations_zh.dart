// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Chinese (`zh`).
class AppLocalizationsZh extends AppLocalizations {
  AppLocalizationsZh([String locale = 'zh']) : super(locale);

  @override
  String get composerPersistentMode => '持久模式';

  @override
  String get composerPersistentHint => '持久模式会持续推进任务，可能消耗更多额度。切换后从下一轮请求生效。';

  @override
  String get composerFastHint => '更快的响应速度，会增加账号额度消耗。切换后从下一轮请求生效。';

  @override
  String get composerFastUnavailable =>
      '模型目录尚未确认此模型支持 Fast，请在 ChatGPT Login 设置中刷新模型目录。';

  @override
  String get composerStandardSpeed => '标准速度';

  @override
  String get composerUltrafastUnavailable => '当前账号的此模型不支持超快模式，请切换速度。';

  @override
  String get activityNamedShowMediaToUser => '向用户展示媒体';

  @override
  String get mediaPlay => '播放';

  @override
  String get mediaPause => '暂停';

  @override
  String get mediaPlaybackFailed => '无法播放此媒体，文件可能损坏或当前设备不支持其编码。';

  @override
  String get readAloudTitle => '朗读';

  @override
  String get readAloudEngine => '朗读引擎（此设备）';

  @override
  String get readAloudOnline => '在线语音';

  @override
  String get readAloudOnlineHint => '使用已连接电脑的 TTS 配置，电脑需要在线。';

  @override
  String get readAloudSystem => '系统语音';

  @override
  String get readAloudSystemHint => '使用此设备的系统音色。';

  @override
  String get readAloudDesktopConfig => '电脑上的朗读配置';

  @override
  String get readAloudVoice => '音色';

  @override
  String get readAloudConfigHint => '音色、风格和服务商请在电脑的语音合成设置中修改。';

  @override
  String get appTitle => 'Mori';

  @override
  String get navSessions => '对话';

  @override
  String get navSettings => '设置';

  @override
  String get connectionReconnecting => '正在连接 Center Server…';

  @override
  String get connectionConnected => '连接成功';

  @override
  String get connectionLostReconnecting => '连接断开，正在连接…';

  @override
  String get connectionLiveChannelDisconnected => '实时连接已断开';

  @override
  String get connectionStillUnreachable => '暂时无法连接 Center Server，请检查网络后重试';

  @override
  String get connectionReconnectBanner => '正在连接…';

  @override
  String get connectionLostBanner => '连接已断开';

  @override
  String get settingsModelConfig => '模型配置';

  @override
  String get settingsSearch => '搜索设置';

  @override
  String get settingsNoResults => '没有匹配的设置';

  @override
  String get settingsComputer => '电脑与连接';

  @override
  String get settingsLook => '外观与语言';

  @override
  String get settingsLookHint => '主题、语言、缩略图清晰度';

  @override
  String get settingsChat => '对话与朗读';

  @override
  String get settingsChatHint => '思考过程、输入框预测、朗读';

  @override
  String get settingsNotifications => '通知与实时活动';

  @override
  String get settingsNotificationsHint => '任务进度、回复预览';

  @override
  String get settingsRuntime => '模型与运行';

  @override
  String get settingsRuntimeHint => '模型配置、审批模式、上下文与输出';

  @override
  String get settingsTitle => '设置';

  @override
  String get settingsNotSignedIn => '未登录';

  @override
  String get settingsConnectPcFirst => '请先完成 PC 连接';

  @override
  String get settingsAppearance => '外观';

  @override
  String get settingsTheme => '主题';

  @override
  String get settingsLanguage => '语言';

  @override
  String get settingsLanguageSystem => '跟随系统';

  @override
  String get settingsLanguageChinese => '简体中文';

  @override
  String get settingsLanguageEnglish => 'English';

  @override
  String get settingsShowBilling => '显示用量';

  @override
  String get settingsShowBillingSubtitle => '在 Composer 中显示对话累计用量和费用。';

  @override
  String get settingsComposerPredictions => '显示输入框预测';

  @override
  String get settingsComposerPredictionsSubtitle =>
      '在 Codex Login 会话回复完成后建议下一条消息，点按填入草稿，不会自动发送。';

  @override
  String get composerPredictionAccept => '填入建议';

  @override
  String get composerPredictionDismiss => '忽略建议';

  @override
  String get settingsThumbnailQuality => '媒体库缩略图清晰度';

  @override
  String get settingsThumbnailQualityDataSaver => '省流量';

  @override
  String get settingsThumbnailQualityBalanced => '均衡';

  @override
  String get settingsThumbnailQualityHigh => '高清';

  @override
  String get settingsThumbnailQualityHint =>
      '会话媒体库的缩略图越清晰，加载时消耗的流量越多。点按图片可查看原图。';

  @override
  String settingsThumbnailQualityMaxEdge(int pixels) {
    return '长边最多 $pixels 像素';
  }

  @override
  String get settingsThumbnailQualitySaveFailed => '无法保存缩略图清晰度。';

  @override
  String get settingsThumbnailQualityDesktopUpgrade => '请更新桌面端以加载更清晰的缩略图。';

  @override
  String get settingsThinkingContent => '思考过程';

  @override
  String get settingsThinkingContentEphemeral => '阅后即焚';

  @override
  String get settingsThinkingContentEphemeralHint => '生成时显示，完成后自动隐藏。';

  @override
  String get settingsThinkingContentCollapsed => '收起';

  @override
  String get settingsThinkingContentCollapsedHint => '完成后默认收起，可随时展开。';

  @override
  String get settingsThinkingContentExpanded => '展开';

  @override
  String get settingsThinkingContentExpandedHint => '完成后默认展开，可随时收起。';

  @override
  String get settingsThemeSystem => '跟随';

  @override
  String get settingsThemeDark => '深色';

  @override
  String get settingsThemeLight => '浅色';

  @override
  String get settingsDefaultMode => '默认模式';

  @override
  String get settingsDefaultModeCaption => '新建对话时的 Composer 模式';

  @override
  String get settingsDefaultBashReviewMode => '默认审批模式';

  @override
  String get settingsDefaultBashReviewModeCaption =>
      '新建对话时 Composer 默认使用的执行审批档位';

  @override
  String get settingsContextWindow => '上下文';

  @override
  String get settingsContextWindowCaption => '全局限制所有对话；模型窗口更小时以模型自身为准';

  @override
  String settingsContextWindowTokens(int tokens) {
    return '$tokens tokens';
  }

  @override
  String get settingsMaxOutputDynamic => '动态计算';

  @override
  String get settingsMaxOutputDynamicCaption =>
      '每次请求按实际窗口 − 本次完整输入 tokens − 1 计算，且不超过模型输出上限。输入计数遵循服务商设置；本地估算并非精确值。';

  @override
  String get settingsMaxOutput => '最大输出';

  @override
  String get settingsMaxOutputCaption =>
      '硬顶：实际请求的 max_tokens 为 min(模型配置, 该上限)，未配置时用此默认值，且不超过上下文减 1';

  @override
  String settingsMaxOutputTokens(int tokens) {
    return '$tokens tokens';
  }

  @override
  String get settingsSessionDefaults => '会话默认';

  @override
  String get settingsAutoConnectDesktop => '启动时自动连接上次电脑';

  @override
  String get settingsAutoConnectDesktopSubtitle =>
      '开启后自动连接上次使用的电脑并显示会话列表；关闭后显示电脑列表';

  @override
  String get settingsRuntimeConfig => '运行配置';

  @override
  String get settingsModels => '更多模型';

  @override
  String get settingsModelsCaption => '新建对话的默认辅助模型、审批模型与视觉模型';

  @override
  String get settingsAccount => '账户';

  @override
  String get settingsSwitchPc => '切换电脑';

  @override
  String get settingsSwitchPcSubtitle => '选择或绑定其他 Desktop 设备';

  @override
  String get setupUnpairPc => '移除电脑';

  @override
  String setupUnpairPcTitle(String name) {
    return '从账号中删除 $name？';
  }

  @override
  String get setupUnpairPcMessage =>
      '将解除该电脑与云端的连接，之后无法再从手机控制它。丢失或找不到的电脑也可以在此清理。';

  @override
  String get setupUnpairPcPasswordHint => '输入与 Desktop 相同的账号密码';

  @override
  String get setupUnpairPcWrongPassword => '密码不正确，请重试。';

  @override
  String get setupUnpairPcPasswordRequired => '请输入密码。';

  @override
  String setupUnpairPcDone(String name) {
    return '已从账号中删除 $name';
  }

  @override
  String get authInvalidCredentials => '邮箱或密码不正确。';

  @override
  String get settingsSignOut => '退出登录';

  @override
  String get settingsSignedOut => '已退出登录';

  @override
  String get settingsRealtimeStatus => '实时连接';

  @override
  String get settingsRealtimeConnected => '已连接';

  @override
  String get settingsRealtimeConnecting => '连接中…';

  @override
  String get settingsRealtimeDisconnected => '未连接';

  @override
  String get settingsRealtimeError => '连接异常';

  @override
  String get sessionModeAgentDescription => 'Agent 直接处理任务，并按需要调用已启用的子 Agent。';

  @override
  String get sessionModePlanDescription => '先生成计划并等待确认，批准后再进入执行。';

  @override
  String get sessionModeAskDescription => '只读回答与代码探索，不修改文件、不执行命令。';

  @override
  String get composerSessionModePrompt => '想以何种方式工作？';

  @override
  String get composerSessionModeLocked => '当前对话进行中，工作模式不可修改';

  @override
  String get relativeTimeJustNow => '刚刚';

  @override
  String relativeTimeMinutes(int count) {
    return '$count 分钟';
  }

  @override
  String relativeTimeHours(int count) {
    return '$count 小时';
  }

  @override
  String relativeTimeDays(int count) {
    return '$count 天';
  }

  @override
  String relativeTimeWeeks(int count) {
    return '$count 周';
  }

  @override
  String relativeTimeMonths(int count) {
    return '$count 月';
  }

  @override
  String relativeTimeYears(int count) {
    return '$count 年';
  }

  @override
  String get commonCancel => '取消';

  @override
  String get commonSave => '保存';

  @override
  String get commonClose => '关闭';

  @override
  String get commonRetry => '重试';

  @override
  String get commonSubmit => '提交';

  @override
  String get commonProcessing => '处理中…';

  @override
  String get commonExpand => '展开';

  @override
  String get commonCollapse => '收起';

  @override
  String get commonBack => '返回';

  @override
  String get commonRefresh => '刷新状态';

  @override
  String get commonDelete => '删除';

  @override
  String get commonEnable => '启用';

  @override
  String get commonEnabled => '已启用';

  @override
  String get commonDisabled => '已停用';

  @override
  String get commonNotConfigured => '未配置';

  @override
  String get commonUnavailable => '未提供';

  @override
  String get commonLoading => '加载中…';

  @override
  String get filePreviewUnsupported => '不支持预览';

  @override
  String get filePreviewLoadFailed => '文件加载失败';

  @override
  String get filePreviewResourceFailed => '关联资源加载失败';

  @override
  String get filePreviewTooLarge => '文件过大，暂不支持预览';

  @override
  String get filePreviewTextTooLarge => '文本文件过大，暂不支持预览';

  @override
  String get filePreviewEmpty => '文件为空';

  @override
  String get filePreviewDecodeFailed => '文件内容无法解码';

  @override
  String get filePreviewSource => '源码';

  @override
  String get filePreviewRendered => '预览';

  @override
  String get filePreviewNoContext => '当前会话没有可用的文件目录';

  @override
  String get filePreviewDirectoryEmpty => '文件夹为空';

  @override
  String get commonOnline => '在线';

  @override
  String get commonOffline => '离线';

  @override
  String get commonChecking => '检测中';

  @override
  String get commonNotSelected => '未选择';

  @override
  String get toolbarSearch => '搜索对话和项目';

  @override
  String get toolbarOpenProject => '打开项目';

  @override
  String get toolbarSwitchPc => '切换电脑';

  @override
  String get threadsTitle => '对话';

  @override
  String get threadNew => '新建对话';

  @override
  String get threadTitleGenerating => '正在生成标题…';

  @override
  String get threadMore => '更多';

  @override
  String get threadAttentionTitle => '需要关注';

  @override
  String get threadAttentionEmpty => '暂无需要处理的对话';

  @override
  String get threadAttentionPlan => '计划审批';

  @override
  String get threadAttentionBash => '操作审批';

  @override
  String get threadBackToBottom => '回到底部';

  @override
  String get threadWorkspaceCopied => '工作目录已复制';

  @override
  String get threadNoSessions => '暂无对话';

  @override
  String get threadsLoadFailedTitle => '无法加载对话列表';

  @override
  String get threadSearchHint => '搜索对话标题或项目';

  @override
  String get threadSearchClear => '清除';

  @override
  String get threadSearchRunning => '正在运行';

  @override
  String get threadSearchSessions => '对话';

  @override
  String get threadSearchProjects => '项目';

  @override
  String get threadSearchNoResults => '没有匹配的对话或项目';

  @override
  String get projectFallbackName => '项目';

  @override
  String get projectNoProjects => '还没有项目';

  @override
  String get projectNoProjectsHint => '点右上角打开项目，输入 Desktop 上的路径即可开始。';

  @override
  String get projectOpen => '打开项目';

  @override
  String get projectOpening => '正在读取 Desktop 文件夹…';

  @override
  String get projectOpenCurrentFolder => '打开当前文件夹';

  @override
  String get projectNoSubfolders => '此文件夹没有子文件夹';

  @override
  String get projectParentFolder => '上一级';

  @override
  String get projectOpened => '项目已打开';

  @override
  String get projectPin => '置顶';

  @override
  String get projectUnpin => '取消置顶';

  @override
  String get projectRemove => '移除项目';

  @override
  String get projectNoPcSelected => '未选择 PC';

  @override
  String get approvalReject => '拒绝';

  @override
  String get approvalApprove => '批准';

  @override
  String get approvalApproveExecution => '批准执行';

  @override
  String get approvalPlanTitle => '计划审批';

  @override
  String get approvalUserRequest => '用户请求';

  @override
  String get approvalAnalysis => '分析';

  @override
  String get approvalPlan => '计划';

  @override
  String get approvalToolReadTitle => '工具读取确认';

  @override
  String get approvalBashTitle => '命令执行授权';

  @override
  String get approvalNeedsClarification => '需要澄清';

  @override
  String get approvalClarificationPrevious => '上一题';

  @override
  String get approvalClarificationNext => '下一题';

  @override
  String get approvalClarificationRecommended => '推荐';

  @override
  String get approvalClarificationCustomLabel => '其他（自行输入）';

  @override
  String get approvalClarificationCustomDescription => '填写你自己的回答。';

  @override
  String get approvalClarificationCustomHint => '输入你的回答';

  @override
  String get approvalClarificationCompleteSelection => '确认选择';

  @override
  String get approvalClarificationRequired => '（必填）';

  @override
  String get approvalClarificationEmptySelection => '提交空列表';

  @override
  String get approvalClarificationSupplementalDetails => '补充说明';

  @override
  String get approvalSeverityCritical => '严重';

  @override
  String get approvalSeverityHigh => '高';

  @override
  String get approvalSeverityMedium => '中';

  @override
  String get approvalSeverityLow => '低';

  @override
  String get approvalSkip => '跳过';

  @override
  String get approvalYes => '是';

  @override
  String get approvalImplementPlan => '实施计划';

  @override
  String get approvalPlanExpand => '展开计划';

  @override
  String get approvalPlanCollapse => '收起计划';

  @override
  String get approvalLastRunFailed => '上次执行失败';

  @override
  String get approvalIgnore => '忽略';

  @override
  String get approvalExecutePlan => '执行计划 ↵';

  @override
  String get approvalSubmitEnter => '提交 ↵';

  @override
  String get approvalReviewEvidence => '审查证据';

  @override
  String get approvalAutoReviewFailedTitle => '自动审批未通过';

  @override
  String get approvalAutoReviewFailedHint => '请先阅读审批模型给出的风险说明，再决定是否放行。';

  @override
  String get approvalAutoReviewErrorTitle => '自动审批请求失败';

  @override
  String get approvalAutoReviewErrorHint => '审批模型未返回有效审批结果，已转人工审批。下方为原始错误信息。';

  @override
  String get composerAddImage => '添加图片';

  @override
  String get composerImage => '图片';

  @override
  String get composerFile => '文件';

  @override
  String get composerPlusModeSection => '对话模式';

  @override
  String get composerPlusActionSection => '更多操作';

  @override
  String get composerPlusConfigSection => '配置';

  @override
  String get composerPlusPlanHint => '先制定计划，再执行修改';

  @override
  String get composerPlusAskHint => '问答与分析，不直接修改文件';

  @override
  String get composerPlusImageHint => '上传设计稿、截图或本地图片';

  @override
  String get composerPlusFileHint => '从手机上传文件';

  @override
  String get composerPlusScheduleHint => '延时发送或按周期发送到当前对话';

  @override
  String get composerPlusFirstMessageHint => '让第一条消息在指定时间发送';

  @override
  String get composerPlusConfigHint => '主 Agent、提示词与模型设置';

  @override
  String get composerPlusIntegrationsHint => '浏览器、电脑操作等内置能力';

  @override
  String get composerPlusMcpHint => '连接外部服务与工具';

  @override
  String get composerPlusSkillsHint => '选择当前对话可用的技能';

  @override
  String get composerPlusSubagentsHint => '选择本会话的角色和子模型';

  @override
  String get composerPlusEnabled => '当前开启';

  @override
  String get composerPlusBack => '返回菜单';

  @override
  String get composerPrimaryAgent => '主 Agent';

  @override
  String get composerRuntimeConfig => '运行配置';

  @override
  String get composerPlusMenu => '更多';

  @override
  String composerExitSessionMode(String mode) {
    return '退出$mode';
  }

  @override
  String get composerMcpServers => 'MCP 服务器';

  @override
  String get composerSpeechRecognition => '语音识别';

  @override
  String get composerVoiceInput => '语音输入';

  @override
  String get composerVoiceInputFailed => '语音识别失败';

  @override
  String get composerStopVoiceInput => '停止语音输入';

  @override
  String get composerNoSpeech => '未识别到语音内容';

  @override
  String get composerSendHint => '发送消息…';

  @override
  String get composerSendScheduled => '定时发送';

  @override
  String get composerSendQueue => '排队';

  @override
  String get composerSendSteer => '引导方向';

  @override
  String get composerFollowUp => '跟进';

  @override
  String get composerRequestChanges => '要求后续变更';

  @override
  String composerPendingImage(int index) {
    return '待发送图片 $index';
  }

  @override
  String composerRemoveImage(int index) {
    return '移除图片 $index';
  }

  @override
  String get voiceListening => '正在聆听';

  @override
  String get voiceTapToStop => '说完后轻触任意处停止';

  @override
  String get voiceStop => '停止';

  @override
  String get setupConnectPc => '互联';

  @override
  String get setupPrevious => '上一步';

  @override
  String get setupNext => '下一步';

  @override
  String get setupEnterApp => '进入应用';

  @override
  String get setupTestConnection => '测试连接';

  @override
  String get setupRetestConnection => '重新测试';

  @override
  String get setupConnectionError => '连接异常';

  @override
  String get setupRetryConnection => '重试连接';

  @override
  String get setupCompleteServerFirst => '请先完成服务器配置';

  @override
  String get setupLogin => '登录';

  @override
  String get setupRegister => '注册';

  @override
  String get setupEmail => '邮箱';

  @override
  String get setupPassword => '密码';

  @override
  String get setupRegisterAndLogin => '注册并登录';

  @override
  String get setupPairingCode => '配对码';

  @override
  String get setupPairingCodeHint => '8 位';

  @override
  String get setupScan => '扫码';

  @override
  String get setupBind => '绑定';

  @override
  String get setupCompleteLoginFirst => '请先完成登录';

  @override
  String get setupBindPcFirst => '请先登录账号';

  @override
  String get setupNoBoundDevices => '暂无已注册的 PC';

  @override
  String get setupNoRegisteredPcs => '账号下还没有已登录的 PC。请先在 Desktop 登录同一账号。';

  @override
  String get setupScanPcCode => '连接你的电脑';

  @override
  String get setupScanPcCodeHint => '在桌面端打开「设置 → 互联」，选择连接方式后扫码。';

  @override
  String get directUnreachable => '无法连接电脑。请检查两端的 Tailscale 网络和电脑上的直连开关。';

  @override
  String get directIdentityChanged => '电脑证书已变更。请核对设备后重新扫码。';

  @override
  String get directExpired => '二维码已失效，请在电脑上重新生成。';

  @override
  String get directInterrupted => '直连已中断，请检查网络后重试。';

  @override
  String get directIncompatible => '请更新两端的 Mori，重新生成二维码并扫码。';

  @override
  String get directEnterLink => '粘贴配对链接';

  @override
  String get directLinkHint => '在电脑的「互联 → Tailscale → 配对手机」中复制链接，保持配对窗口打开。';

  @override
  String get directInvalidLink => '请输入完整的 Mori 配对链接。';

  @override
  String get directEditAddress => '修改连接地址';

  @override
  String get directEditHint =>
      '输入这台电脑的新 Tailscale IPv4 或完整的 .ts.net 域名。验证通过后才会保存。';

  @override
  String get directInvalidAddress => '地址格式不正确，请勿包含端口。';

  @override
  String get directConnect => '连接';

  @override
  String get directCloudSetup => '手动配置 Supabase 账号与云端同步';

  @override
  String get directPending => '配对尚未确认，轻点重试';

  @override
  String get directChooseRoute => '选择连接方式';

  @override
  String get directRouteHint => '仅本次选择的通道会用于远控，不会自动切换。';

  @override
  String get directComputers => '已配对的电脑';

  @override
  String get directForget => '忘记电脑';

  @override
  String get directForgetHint =>
      '从本机删除配对凭据。要撤销远控授权，请在电脑端的 Tailscale 卡片中管理已授权的手机。';

  @override
  String get directRevoked => '这台电脑已撤销授权，请重新扫码配对。';

  @override
  String get setupDirectHint => '加入同一网络即可直连，无需账号';

  @override
  String get setupCloudHint => '登录后可远控并同步云端设置';

  @override
  String get setupScanConnect => '扫码连接';

  @override
  String get setupManualConfiguration => '手动配置';

  @override
  String get setupSelectPc => '选择电脑';

  @override
  String get setupSelectPcHint => '选中一台已登录的 Desktop 进入应用。扫码仅用于连接服务器。';

  @override
  String get setupCurrent => '当前';

  @override
  String get setupBound => '已连接';

  @override
  String get setupSelectOnlinePcFirst => '请选择一台在线 PC 后再进入应用';

  @override
  String get setupBindNewPc => '扫码连接';

  @override
  String get pairingScanTitle => '扫描连接码';

  @override
  String get pairingScanHint => '将 Desktop 连接页的二维码放入框内';

  @override
  String get pairingTorchOn => '打开灯光';

  @override
  String get pairingTorchOff => '关闭灯光';

  @override
  String get setupWizardServerTitle => '配置 Supabase';

  @override
  String get setupWizardLoginTitle => '注册 / 登录';

  @override
  String get setupWizardBindTitle => '查找电脑';

  @override
  String get setupWizardSelectTitle => '选择电脑';

  @override
  String get setupWizardServerSubtitle => '填写 Supabase 项目 URL 与 anon key';

  @override
  String get setupWizardLoginSubtitle => '登录账号并注册本机为移动设备';

  @override
  String get setupWizardBindSubtitle => '登录后自动发现同一账号下的 PC';

  @override
  String get setupWizardSelectSubtitle => '选择要远程操控的 PC';

  @override
  String get setupWizardServerShort => 'Supabase';

  @override
  String get setupWizardAccountShort => '账号';

  @override
  String get setupWizardPairShort => '发现';

  @override
  String get setupStatusServerReachable => 'Supabase 可达';

  @override
  String get setupStatusServerHelp => '请检查项目 URL、anon key 与网络';

  @override
  String get setupStatusAccountDevice => '账号与手机设备';

  @override
  String get setupStatusRegisteringDevice => '正在注册本机设备…';

  @override
  String get setupStatusLiveChannel => '实时连接 (Realtime)';

  @override
  String get setupStatusCenterConnected => '已连接 Supabase';

  @override
  String get setupSupabaseUrlLabel => 'Supabase URL';

  @override
  String get setupSupabaseUrlHint => 'https://xxxx.supabase.co';

  @override
  String get setupAnonKeyLabel => 'Anon key';

  @override
  String get setupAnonKeyHint => '公开 anon key（不要填 service_role）';

  @override
  String get setupAnonKeyKeep => '留空则保留已保存的 anon key';

  @override
  String get setupStatusConnecting => '正在连接…';

  @override
  String get setupStatusPairPc => '查找电脑';

  @override
  String setupStatusBoundCount(int count) {
    return '已绑定 $count 台';
  }

  @override
  String get setupStatusPairHint => '登录后自动发现同一账号下的 PC';

  @override
  String get setupStatusSelectControlledPc => '选择操控的 PC';

  @override
  String setupStatusCheckingDevice(Object name) {
    return '$name · 检测中…';
  }

  @override
  String setupStatusDeviceOnline(Object name) {
    return '$name · 在线';
  }

  @override
  String setupStatusDeviceOffline(Object name) {
    return '$name · 离线';
  }

  @override
  String get setupStatusDesktopOfflineHelp =>
      'Desktop 当前离线，请确认 Desktop 已连接同一 Server';

  @override
  String get setupStatusWebSocketDisconnected => 'WebSocket 未连接，请重新登录或下拉刷新';

  @override
  String get setupProgressTitle => '连接进度';

  @override
  String get setupConnectedReady => '已连接，选择 PC 后可进入主界面';

  @override
  String setupOpenedDevice(Object name) {
    return '已打开 $name';
  }

  @override
  String setupBoundDevice(Object name) {
    return '已绑定 $name';
  }

  @override
  String setupSelectedDevice(Object name) {
    return '已选择 $name';
  }

  @override
  String setupSelectedDeviceOffline(Object name) {
    return '$name 已选择，但当前离线';
  }

  @override
  String setupDeviceOfflineServerHelp(Object name) {
    return '$name 当前离线，请确认 Desktop 已连接 Server';
  }

  @override
  String setupBoundDeviceOffline(Object name) {
    return '$name 已绑定，但当前离线';
  }

  @override
  String get setupScanNeedsLogin =>
      '已写入服务器信息。请使用与 Desktop 相同的账号密码登录，然后选择要控制的 PC。';

  @override
  String get setupScanServerConfigured => '服务器已配置。请选择要控制的 PC。';

  @override
  String get setupLegacyQr => '二维码缺少服务器信息。请先手动填写 Supabase URL 与 anon key，再登录。';

  @override
  String get setupServerReachable => '服务器连接正常';

  @override
  String get setupServerUnreachable => '无法访问服务器，请检查地址与网络';

  @override
  String get setupServerRequired => '请先完成服务器配置';

  @override
  String get setupLoginSuccess => '登录成功，请选择要控制的 PC';

  @override
  String get setupReconnectAttempted => '已尝试重新连接 WebSocket';

  @override
  String get setupBoundPcFallback => '已连接 PC';

  @override
  String get composerWorkMode => '工作模式';

  @override
  String get composerWorkModeSubtitle => '选择当前对话的运行方式';

  @override
  String get composerMode => '模式';

  @override
  String get composerBashApproval => 'Bash 审批';

  @override
  String get composerBashApprovalSubtitle => '控制命令执行前的确认方式';

  @override
  String get bashReviewAlways => '请求批准';

  @override
  String get bashReviewAlwaysDescription => '编辑工作区外文件或访问互联网时始终询问';

  @override
  String get bashReviewAuto => '替我审批';

  @override
  String get bashReviewAutoDescription => '可能将相关工作区文件内容发送给审批模型。发现风险或审查失败时由你确认。';

  @override
  String get bashReviewAllowAll => '完全访问';

  @override
  String get bashReviewAllowAllDescription => '可不受限制地访问互联网和您电脑上的任何文件';

  @override
  String get bashReviewAllowAllConfirm =>
      '开启「完全访问」后，将尽量自动放行对互联网和本机文件的操作，且不再逐条请求你批准。确定继续？';

  @override
  String get composerSettings => 'Composer 设置';

  @override
  String get composerUnsupportedImage => '仅支持 JPEG、PNG、GIF 和 WebP 图片';

  @override
  String get composerImageTooLarge => '图片不能超过 20 MB';

  @override
  String composerFilePickFailed(String error) {
    return '文件选择或上传失败：$error';
  }

  @override
  String get composerOrchestrationSelection => '协作配置';

  @override
  String activityToolIncomplete(Object text) {
    return '工具未完成 · $text';
  }

  @override
  String activityReadFiles(Object count) {
    return '已读取 $count 个文件';
  }

  @override
  String activityWroteFiles(Object count) {
    return '已写入 $count 个文件';
  }

  @override
  String activityEditedFiles(Object count) {
    return '已编辑 $count 个文件';
  }

  @override
  String get activitySearchedCode => '已搜索代码';

  @override
  String activitySearchedCodeTimes(Object count) {
    return '已搜索代码 $count 次';
  }

  @override
  String activityRanCommands(Object count) {
    return '已运行 $count 条命令';
  }

  @override
  String activityCalledSubagents(Object count) {
    return '已调用 $count 个子 Agent';
  }

  @override
  String activityRanTools(Object count) {
    return '已执行 $count 个工具';
  }

  @override
  String activityDetailCreateTask(Object suffix) {
    return '创建了任务$suffix';
  }

  @override
  String activityDetailUpdateTask(Object suffix) {
    return '更新了任务$suffix';
  }

  @override
  String activityDetailWrite(Object suffix) {
    return '写入了$suffix';
  }

  @override
  String activityDetailEdit(Object suffix) {
    return '编辑了$suffix';
  }

  @override
  String activityDetailRead(Object suffix) {
    return '读取了$suffix';
  }

  @override
  String activityDetailSearch(Object suffix) {
    return '搜索了$suffix';
  }

  @override
  String activityDetailWebSearch(Object suffix) {
    return '联网搜索$suffix';
  }

  @override
  String activityDetailAgent(Object suffix) {
    return '调用了子 Agent$suffix';
  }

  @override
  String activityDetailTool(Object suffix) {
    return '执行了$suffix';
  }

  @override
  String activityWebSearches(Object count) {
    return '已联网搜索 $count 次';
  }

  @override
  String activitySummaryWeb(Object count) {
    return '已联网 $count 次';
  }

  @override
  String activitySummaryCreatedTasks(Object count) {
    return '已创建 $count 个任务';
  }

  @override
  String activitySummaryUpdatedTasks(Object count) {
    return '已更新任务 $count 次';
  }

  @override
  String activitySummarySkills(Object count) {
    return '已读取 $count 个技能';
  }

  @override
  String activitySummaryMcpTools(Object count) {
    return '已调用 $count 个 MCP 工具';
  }

  @override
  String activitySummaryImages(Object count) {
    return '已处理 $count 张图像';
  }

  @override
  String activitySummaryBrowser(Object count) {
    return '已操作浏览器 $count 次';
  }

  @override
  String activitySummaryComputerUse(Object count) {
    return '电脑操作 $count 次';
  }

  @override
  String activityRunningRead(Object suffix) {
    return '正在读取$suffix';
  }

  @override
  String activityRunningWrite(Object suffix) {
    return '正在写入$suffix';
  }

  @override
  String activityRunningEdit(Object suffix) {
    return '正在编辑$suffix';
  }

  @override
  String activityRunningSearch(Object suffix) {
    return '正在搜索$suffix';
  }

  @override
  String activityRunningWebSearch(Object suffix) {
    return '正在联网搜索$suffix';
  }

  @override
  String activityRunningWebFetch(Object suffix) {
    return '正在获取$suffix';
  }

  @override
  String activityRunningCommand(Object suffix) {
    return '正在运行$suffix';
  }

  @override
  String activityRunningAgent(Object suffix) {
    return '正在调用子 Agent$suffix';
  }

  @override
  String activityRunningTool(Object suffix) {
    return '正在执行$suffix';
  }

  @override
  String activityRunningSkill(Object suffix) {
    return '正在读取技能$suffix';
  }

  @override
  String activityRunningMcp(Object suffix) {
    return '正在调用 MCP$suffix';
  }

  @override
  String get activityRunningMcpSearch => '正在查找 MCP 工具';

  @override
  String get activityRunningImageCreate => '正在生成图片';

  @override
  String get activityRunningComputerUse => '正在操控电脑';

  @override
  String activityRunningBrowserOpen(Object suffix) {
    return '正在打开$suffix';
  }

  @override
  String activityRunningTaskCreate(Object suffix) {
    return '正在创建任务$suffix';
  }

  @override
  String activityRunningTaskUpdate(Object suffix) {
    return '正在更新任务$suffix';
  }

  @override
  String activityDoneRead(Object suffix) {
    return '读取了$suffix';
  }

  @override
  String get activityDoneReadFallback => '读取了文件';

  @override
  String activityDoneWrite(Object suffix) {
    return '写入了$suffix';
  }

  @override
  String get activityDoneWriteFallback => '写入了文件';

  @override
  String activityDoneEdit(Object suffix) {
    return '编辑了$suffix';
  }

  @override
  String get activityDoneEditFallback => '编辑了文件';

  @override
  String activityDoneSearch(Object suffix) {
    return '搜索了$suffix';
  }

  @override
  String get activityDoneSearchFallback => '搜索了代码';

  @override
  String activityDoneWebSearch(Object suffix) {
    return '联网搜索了$suffix';
  }

  @override
  String get activityDoneWebSearchFallback => '联网搜索了';

  @override
  String activityDoneWebFetch(Object suffix) {
    return '获取了$suffix';
  }

  @override
  String get activityDoneWebFetchFallback => '获取了网页';

  @override
  String activityDoneCommand(Object suffix) {
    return '运行了$suffix';
  }

  @override
  String get activityDoneCommandFallback => '运行了命令';

  @override
  String activityDoneAgent(Object suffix) {
    return '调用了子 Agent$suffix';
  }

  @override
  String get activityDoneAgentFallback => '调用了子 Agent';

  @override
  String activityDoneTaskCreate(Object suffix) {
    return '创建了任务$suffix';
  }

  @override
  String get activityDoneTaskCreateFallback => '创建了任务';

  @override
  String activityDoneTaskUpdate(Object suffix) {
    return '更新了任务$suffix';
  }

  @override
  String get activityDoneTaskUpdateFallback => '更新了任务';

  @override
  String activityDoneSkill(Object suffix) {
    return '读取了技能$suffix';
  }

  @override
  String get activityDoneSkillFallback => '读取了技能';

  @override
  String activityDoneMcp(Object suffix) {
    return '调用了 MCP$suffix';
  }

  @override
  String get activityDoneMcpFallback => '调用了 MCP 工具';

  @override
  String get activityDoneMcpSearch => '查找 MCP 工具';

  @override
  String activityDoneTool(Object suffix) {
    return '执行了$suffix';
  }

  @override
  String get activityDoneToolFallback => '执行了工具';

  @override
  String get activityDoneImageCreate => '生成了图片';

  @override
  String get activityDoneComputerUse => '操控了电脑';

  @override
  String activityDoneBrowserOpen(Object suffix) {
    return '打开了$suffix';
  }

  @override
  String get activityNamedFinalizePlan => '提交计划';

  @override
  String get activityNamedCreateImage => '生成图片';

  @override
  String get activityNamedComputerUse => '电脑操作';

  @override
  String get activityNamedViewImage => '查看图像';

  @override
  String get activityNamedDisplayImage => '展示图像';

  @override
  String get activityNamedPublishHtml => '发布 HTML 页面';

  @override
  String get activityNamedAgentBrowserOpen => '打开网页';

  @override
  String get activityNamedAgentBrowserSnapshot => '页面快照';

  @override
  String get activityNamedAgentBrowserClick => '浏览器点击';

  @override
  String get activityNamedAgentBrowserFill => '填写表单';

  @override
  String get activityNamedAgentBrowserScreenshot => '网页截图';

  @override
  String get activityNamedAgentBrowserGetUrl => '读取网址';

  @override
  String get activityNamedAgentBrowserTabList => '列出标签页';

  @override
  String get activityNamedAgentBrowserTabNew => '新建标签页';

  @override
  String get activityNamedAgentBrowserTabSwitch => '切换标签页';

  @override
  String get activityNamedBrowser => '浏览器操作';

  @override
  String get activityNamedWebSearch => '联网搜索';

  @override
  String get activityNamedWebFetch => '获取网页';

  @override
  String get activityCreatingTask => '正在创建任务';

  @override
  String get activityCreatedTask => '已创建任务';

  @override
  String get activityUpdatingTask => '正在更新任务';

  @override
  String get activityUpdatedTask => '已更新任务';

  @override
  String get activityWriting => '正在写入';

  @override
  String activityWritingFileTarget(Object target) {
    return '正在写入 $target';
  }

  @override
  String get activityWritingFile => '正在准备写入文件';

  @override
  String activityWritingReadTarget(Object target) {
    return '正在读取 $target';
  }

  @override
  String get activityWritingRead => '正在准备读取文件';

  @override
  String activityWritingCommandTarget(Object target) {
    return '正在调用 $target';
  }

  @override
  String get activityWritingCommand => '正在准备写入命令';

  @override
  String activityWritingTool(Object tool) {
    return '正在调用 $tool';
  }

  @override
  String get activityWritingUnknown => '正在准备调用工具';

  @override
  String get activityWrote => '已写入';

  @override
  String get activityEditing => '正在编辑';

  @override
  String get activityEdited => '已编辑';

  @override
  String get activityEditedFile => '编辑了文件';

  @override
  String get activityReading => '正在读取';

  @override
  String get activityRead => '已读取';

  @override
  String get activitySearching => '正在搜索';

  @override
  String get activitySearched => '已搜索';

  @override
  String get activityRunning => '正在运行';

  @override
  String get activityRan => '已运行';

  @override
  String get activityRanCommand => '运行了命令';

  @override
  String activityViewImages(Object count) {
    return '查看 $count 张图片';
  }

  @override
  String get activityImageViewViewing => '正在查看 1 张图像';

  @override
  String get activityImageViewViewed => '已查看 1 张图像';

  @override
  String get activityImageDisplayViewing => '正在向你展示媒体';

  @override
  String get activityImageDisplayViewed => '已向你展示媒体';

  @override
  String get activityImageDisplayErrorReadFailed => '加载展示媒体失败。';

  @override
  String get activityImageDisplayTapToRetry => '点击重试';

  @override
  String activityImageDisplayLoadingPercent(int percent) {
    return '$percent%';
  }

  @override
  String get taskImageDisplayHistory => '展示媒体';

  @override
  String get taskImageGenerationHistory => '绘画任务';

  @override
  String get taskHtmlHostHistory => 'HTML 页面';

  @override
  String get taskImageGenerationEmpty => '暂无绘画任务';

  @override
  String get taskHtmlHostEmpty => '暂无 HTML 页面';

  @override
  String get taskHtmlHostOpenFailed => '无法打开页面';

  @override
  String get taskImageGenerationStatusRunning => '进行中';

  @override
  String get taskImageGenerationStatusCompleted => '已完成';

  @override
  String get taskImageGenerationStatusFailed => '失败';

  @override
  String get taskHtmlHostStatusCompleted => '已完成';

  @override
  String get taskHtmlHostStatusFailed => '失败';

  @override
  String get activityHtmlHostPublishing => '正在发布 HTML 页面';

  @override
  String get activityHtmlHostPublished => '已发布 HTML 页面';

  @override
  String get activityImageViewLoading => '正在读取本地图片…';

  @override
  String get activityImageViewLocalPath => '本地路径';

  @override
  String activityImageViewPreviewAlt(String name) {
    return '已查看的图片：$name';
  }

  @override
  String activityImageViewOpen(String name) {
    return '放大查看 $name';
  }

  @override
  String get activityImageViewErrorInvalidPath => '图片路径不是有效的绝对路径。';

  @override
  String get activityImageViewErrorNotFound =>
      '文件不存在，或该路径属于远程执行环境，Desktop 无法直接读取。';

  @override
  String get activityImageViewErrorSymbolicLink => '为避免读取目标不明确，图片预览不接受符号链接。';

  @override
  String get activityImageViewErrorNotFile => '该路径不是常规文件。';

  @override
  String get activityImageViewErrorTooLarge => '图片超过 20 MB，无法在 Feed 中预览。';

  @override
  String get activityImageViewErrorUnsupportedType =>
      '文件内容不是受支持的 PNG、JPEG、GIF 或 WebP 图片。';

  @override
  String get activityImageViewErrorBridgeUnavailable => 'Desktop 图片读取通道不可用。';

  @override
  String get activityImageViewErrorReadFailed => '读取图片失败。';

  @override
  String get activityCallingSubagent => '正在调用子 Agent';

  @override
  String get activityCalledSubagent => '已调用子 Agent';

  @override
  String get activityExecuting => '正在执行';

  @override
  String get activityExecuted => '已执行';

  @override
  String activityListPair(Object first, Object second) {
    return '$first和$second';
  }

  @override
  String activityListEnd(Object head, Object last) {
    return '$head和$last';
  }

  @override
  String get activityJoinSeparator => '、';

  @override
  String get activityProcessing => '处理中';

  @override
  String get activityProcessed => '已处理';

  @override
  String get activityStoppedByYou => '你停止了';

  @override
  String activityStoppedByYouAfter(String duration) {
    return '你在 $duration 后停止了';
  }

  @override
  String get activityStoppedUnexpectedly => '运行停止了';

  @override
  String activityStoppedUnexpectedlyAfter(String duration) {
    return '运行 $duration 后停止了';
  }

  @override
  String get activityExecutionProcess => '执行过程';

  @override
  String get activityExecutionResult => '本轮执行结果';

  @override
  String get activityFinalOutput => '最终输出';

  @override
  String get activityExpandFull => '展开全文';

  @override
  String get activityCopyMessage => '复制消息';

  @override
  String get activitySpeakMessage => '朗诵消息';

  @override
  String get activityStopSpeaking => '停止朗诵';

  @override
  String get ttsUnavailable => '当前设备不支持语音合成';

  @override
  String get activityMessageCopied => '已复制';

  @override
  String get activityClarificationAnswer => '询问回答';

  @override
  String activityApprovalRejected(String tool) {
    return '已拒绝 $tool 审批';
  }

  @override
  String get activityApprovalFeedback => '你的反馈';

  @override
  String get activityNoneSelected => '（未选择）';

  @override
  String get activityContinue => '继续';

  @override
  String get activityThinking => '正在思考';

  @override
  String get activityDeepThinkingDone => '已思考';

  @override
  String activityRunFailed(Object suffix) {
    return '运行失败$suffix';
  }

  @override
  String activityRunningSuffix(Object suffix) {
    return '正在运行$suffix';
  }

  @override
  String activityRanSuffix(Object suffix) {
    return '已运行$suffix';
  }

  @override
  String get activityFailed => '失败';

  @override
  String activitySubagentTask(Object title) {
    return '$title 子 Agent 任务';
  }

  @override
  String get activityTaskGoal => '任务目标';

  @override
  String get activityWaitingMission => '等待任务说明…';

  @override
  String get activityWaitingEvents => '等待执行事件…';

  @override
  String get activityWorking => '工作中';

  @override
  String get activityCompressingContext => '正在自动压缩上下文';

  @override
  String get activityContextCompressed => '上下文已自动压缩';

  @override
  String get activityContextCompressionFailed => '上下文压缩失败';

  @override
  String get activityContextCompressionPaused => '自动上下文压缩已暂停';

  @override
  String get activityWebSearch => '联网搜索';

  @override
  String get activityWebSearchFetch => '获取网页';

  @override
  String get activityWebSearchSearching => '搜索中…';

  @override
  String get activityWebSearchFetching => '获取中…';

  @override
  String get activityWebSearchFailed => '失败';

  @override
  String get activityWebSearchCompleted => '已完成';

  @override
  String get activityWebSearchQuery => '查询';

  @override
  String get activityWebSearchStatus => '状态';

  @override
  String get activityWebSearchAction => '动作';

  @override
  String get activityWebSearchPattern => '匹配';

  @override
  String get activityWebSearchQueries => '查询集';

  @override
  String get activityWebSearchDuration => '耗时';

  @override
  String get activityWebSearchOpenPage => '打开页面';

  @override
  String get activityWebSearchFindInPage => '页内查找';

  @override
  String get activityPromptCacheDrop => '提示词缓存命中率大幅下降';

  @override
  String get activityPreparingRetry => '准备重试';

  @override
  String get activityRunDiagnostics => '运行诊断';

  @override
  String activityAllowOutsideWorkspace(Object tool) {
    return '允许在工作区外执行 $tool？';
  }

  @override
  String get activityToolPermissionRequired => '需要确认工具权限';

  @override
  String get activityReadSkill => '读取技能';

  @override
  String get activityStartSubagent => '启动子 Agent';

  @override
  String get activityConnectionFailed => '连接失败';

  @override
  String activityConnectionFailedHttp(Object status) {
    return '连接失败 · HTTP $status';
  }

  @override
  String activityReconnectAttempt(Object attempt, Object max) {
    return '重连 $attempt/$max';
  }

  @override
  String get roleVision => '视觉理解';

  @override
  String get roleExplore => '探索';

  @override
  String get roleArchitect => '架构';

  @override
  String get roleCoder => '编程';

  @override
  String get roleReviewer => '审查';

  @override
  String get roleTester => '测试';

  @override
  String get toolRead => '读取';

  @override
  String get toolWrite => '写入';

  @override
  String get toolEdit => '编辑';

  @override
  String get toolSearch => '搜索';

  @override
  String get toolFind => '查找';

  @override
  String get toolRunCommand => '运行命令';

  @override
  String get toolCall => '调用';

  @override
  String get toolUpdateTasks => '更新任务';

  @override
  String get toolCreateTask => '创建任务';

  @override
  String get toolListTasks => '列出任务';

  @override
  String get toolReadTaskOutput => '读取任务输出';

  @override
  String get toolClarify => '澄清问题';

  @override
  String get toolWebSearch => '联网搜索';

  @override
  String get toolWebFetch => '获取网页';

  @override
  String get threadTasks => '任务进度';

  @override
  String get threadAutoRead => '自动朗读';

  @override
  String get threadPlan => '计划';

  @override
  String get threadPlanEmpty => '暂无可查看的计划';

  @override
  String get threadCodeReview => '代码审查';

  @override
  String get threadCommitPush => '提交与推送';

  @override
  String get threadStartFirstForTasks => '请先开始对话后再查看任务进度';

  @override
  String get threadSelectOrchestrationFirst => '请先在 Composer 设置中选择协作配置';

  @override
  String get threadLoadingCommit => '正在加载提交信息…';

  @override
  String get threadCommittedPushed => '已提交并推送到远程';

  @override
  String get threadPushed => '已推送到远程';

  @override
  String get threadCommitted => '已提交';

  @override
  String threadPullBehind(Object count) {
    return '拉取（落后 $count）';
  }

  @override
  String get threadFetch => '抓取';

  @override
  String get threadPulling => '正在拉取…';

  @override
  String get threadPullConflictDesktop => '拉取产生冲突，请在 Desktop 处理';

  @override
  String threadPullConflictFiles(Object files) {
    return '拉取冲突：$files';
  }

  @override
  String get threadPullSuccess => '拉取成功';

  @override
  String get threadAlreadySynced => '当前分支已与远程同步';

  @override
  String get threadFetching => '正在抓取…';

  @override
  String get threadFetchComplete => '抓取完成';

  @override
  String get threadTaskListEmpty => '暂无任务列表';

  @override
  String get threadTaskInProgress => '进行中';

  @override
  String get threadTaskCompleted => '已完成';

  @override
  String get threadTaskBlocked => '受阻';

  @override
  String get threadTaskStopped => '已停止';

  @override
  String get threadTaskPending => '待执行';

  @override
  String get threadDesktopDisconnected => '未连接 Desktop';

  @override
  String get threadNpmScriptsEmpty => '未找到 package.json scripts';

  @override
  String get threadNpmScriptsSearchHint => '搜索脚本';

  @override
  String get threadNpmScriptsNoMatches => '没有匹配的脚本';

  @override
  String get threadExtraArgs => '附加参数';

  @override
  String threadExtraArgsValue(Object args) {
    return '附加参数：$args';
  }

  @override
  String get threadCustomizeScript => '自定义命令';

  @override
  String get threadPrefixCommand => '前置命令';

  @override
  String get threadPrefixCommandHint =>
      '例如 nvm use 20 && export NODE_ENV=production';

  @override
  String get threadRun => '运行';

  @override
  String get threadRunStarting => '启动中';

  @override
  String get threadRunRunning => '运行中';

  @override
  String get threadRunCompleted => '已完成';

  @override
  String get threadRunFailed => '执行失败';

  @override
  String get threadRunStopped => '已停止';

  @override
  String get threadStopping => '停止中';

  @override
  String get threadStop => '停止';

  @override
  String get threadWaitingCommandOutput => '等待 Desktop 返回命令输出…';

  @override
  String get threadOutputTruncated => '输出过长，已仅保留最近内容';

  @override
  String get threadDelete => '删除对话';

  @override
  String threadDeleteConfirm(Object title) {
    return '确定删除「$title」？此操作不可撤销。';
  }

  @override
  String get threadDeleted => '对话已删除';

  @override
  String get threadEditGuidanceHint => '编辑引导消息…';

  @override
  String get feedOpening => '正在加载对话';

  @override
  String get threadProjectionLoading => '运行投影加载中…';

  @override
  String get threadProjectionUnavailable => '运行投影尚未就绪';

  @override
  String get threadNoSubagentDetails => '暂无子 Agent 详情';

  @override
  String get threadNoToolDetails => '暂无工具详情';

  @override
  String get threadLoadMoreToolDetails => '加载更多详情';

  @override
  String get threadRequestingDetails => '正在请求详情…';

  @override
  String get threadDetailsFailed => '详情请求失败';

  @override
  String get threadNoDetailsResponse => '未收到详情响应';

  @override
  String get threadZeroDetails => '桌面端返回了 0 条详情';

  @override
  String get threadDetailsUnparseable => '移动端已发起请求，但没有拿到可解析的 detail 结果。';

  @override
  String threadDetailsComplete(Object key, Object kind) {
    return '请求已完成，kind=$kind, key=$key。';
  }

  @override
  String get threadEditingGuidance => '正在编辑引导消息';

  @override
  String get billingTitle => '用量与费用';

  @override
  String get billingComparison => '费用对比';

  @override
  String get billingUnorchestrated => '未编排';

  @override
  String billingPlannerEstimate(Object model) {
    return '按 $model 单价估算';
  }

  @override
  String get billingMainModelEstimate => '按主模型单价估算';

  @override
  String get billingEco => '经济编程';

  @override
  String get billingEcoSubtitle => 'Mori 编排后的实际费用';

  @override
  String get billingSavings => '节省';

  @override
  String get billingTokenUsage => 'Token 用量';

  @override
  String get billingInput => '输入';

  @override
  String get billingOutput => '输出';

  @override
  String get billingCacheHitRate => '缓存命中率';

  @override
  String get billingCacheRead => '缓存读取';

  @override
  String get billingCacheWrite => '缓存写入';

  @override
  String get billingByModel => '按模型';

  @override
  String get billingContext => '上下文';

  @override
  String get billingComposition => '构成';

  @override
  String get billingVsUnorchestrated => '相对未编排估算';

  @override
  String get billingNoComposition => '暂无构成明细';

  @override
  String get usageNoSavings => '暂无节省';

  @override
  String usageSavings(Object cost, Object percent) {
    return '节省 $cost$percent';
  }

  @override
  String get usageFull => '100% 已满';

  @override
  String usageNearLimit(Object percent) {
    return '$percent% 接近上限';
  }

  @override
  String usageAlmostFull(Object percent) {
    return '$percent% 即将触顶';
  }

  @override
  String usageUsed(Object percent) {
    return '$percent% 已用';
  }

  @override
  String get usageAccumulating => '费用累计中…';

  @override
  String get usagePlanHint => '计划阶段已产生的 token 与费用将显示在此处。';

  @override
  String get usageNoRecords => '暂无累计 token 或费用记录。';

  @override
  String get usageCostPlaceholder => '费用 — 有模型请求后显示';

  @override
  String get usageUpdatesPerResponse => '用量随每轮模型响应更新';

  @override
  String get usagePlanUpdates => '计划阶段用量将随模型响应更新';

  @override
  String get usageNoContext => '暂无上下文数据';

  @override
  String get usageContextPlaceholder => '上下文 — 有模型请求后显示';

  @override
  String get diffNoChanges => '工作区暂无未提交变更';

  @override
  String get diffTruncated => 'Diff 内容过长，部分文件可能未完整显示';

  @override
  String diffFilesChanged(Object count) {
    return '$count 个文件已更改';
  }

  @override
  String get diffNoContent => '暂无 diff 内容';

  @override
  String get diffChange => '变更';

  @override
  String diffLine(int start) {
    return '第 $start 行';
  }

  @override
  String diffLineRange(int from, int to) {
    return '第 $from-$to 行';
  }

  @override
  String commitPushFailed(Object error) {
    return '提交已完成，但推送失败：$error';
  }

  @override
  String get commitDestination => '提交到';

  @override
  String get commitNewBranch => '新分支';

  @override
  String get commitCreateBranch => '新建分支';

  @override
  String get commitBranchName => '分支名称';

  @override
  String get commonCreate => '创建';

  @override
  String get commitSelectModel => '选择生成模型';

  @override
  String get commitChanges => '提交变更';

  @override
  String commitFilesSummary(int count, int additions, int deletions) {
    return '$count 个文件 · +$additions -$deletions';
  }

  @override
  String get commitLoadingModels => '加载模型…';

  @override
  String get commitNoModel => '未配置模型';

  @override
  String get commitMessageHint => '提交信息（留空则 AI 生成）';

  @override
  String get commitGenerateMessage => 'AI 生成提交信息';

  @override
  String get commitIncludeUnstaged => '包含未暂存的更改';

  @override
  String get commitCommitting => '提交中…';

  @override
  String get commitPushing => '推送中…';

  @override
  String get commitAndPush => '提交并推送';

  @override
  String commitPushOnlyAhead(Object count) {
    return '仅推送（领先 $count）';
  }

  @override
  String get composerReasoningOff => '关闭';

  @override
  String get composerReasoningLow => '低';

  @override
  String get composerReasoningMedium => '中';

  @override
  String get composerReasoningHigh => '高';

  @override
  String get composerReasoningExtraHigh => '极高';

  @override
  String get composerReasoningMaximum => '最高';

  @override
  String get composerNoSubagents => '桌面端未返回此会话的已启用角色';

  @override
  String get composerOrchestrationNotConfigured => '编排未配置';

  @override
  String get composerModel => '模型';

  @override
  String get composerAcpModelHint => '模型来自 Grok CLI';

  @override
  String get composerAcpModelDefault => 'Grok 默认';

  @override
  String get composerAntigravityModelDefault => 'Antigravity 默认';

  @override
  String get composerAntigravityAccountLocked => '当前对话的账号已锁定';

  @override
  String get composerAntigravityAccountDisconnected => '未登录';

  @override
  String get composerAntigravityAccountUnavailable => '账号不可用';

  @override
  String get composerRefreshModels => '刷新模型';

  @override
  String get composerAcpModelDefaultHint => '与 Grok CLI 当前配置保持一致';

  @override
  String get composerAcpModelCurrent => '当前';

  @override
  String get composerAcpModelLoadFailed => '无法从 Grok CLI 加载模型';

  @override
  String get composerAuxiliaryModel => '辅助模型';

  @override
  String get composerAuxiliaryModelHint => '用于标题生成、Git 提交信息';

  @override
  String get composerAuxiliaryModelManualFallback => '仍可发送；标题不会自动生成，审查将使用手动模式';

  @override
  String get composerAuxiliaryModelNeedsMainAgent => '请先配置主 Agent，再选择辅助模型';

  @override
  String get composerVisionModel => '视觉模型';

  @override
  String get composerVisionModelHint => '用于 image_view 工具；未配置时使用主模型';

  @override
  String get composerVisionModelFollowMain => '未配置时使用当前主模型看图';

  @override
  String get composerVisionModelNeedsMainAgent => '请先配置主 Agent，再选择视觉模型';

  @override
  String get composerAuxiliaryModelHintAcp => '用于标题生成、命令自动审批';

  @override
  String get composerVisionModelHintAcp => '用于看图；未配置时使用 Grok 模型';

  @override
  String get composerCoreKind => 'Harness';

  @override
  String get auxiliaryModelRequiredForAutoReview => '尚未配置审批模型，无法启用自动审查';

  @override
  String get auxiliaryModelAutoReviewFallback => '尚未配置审批模型，已切换为手动审查并继续发送';

  @override
  String get composerReasoning => '推理';

  @override
  String get composerReasoningIntensity => '推理';

  @override
  String get composerAdvanced => '高级';

  @override
  String get composerAux => '辅助';

  @override
  String get composerVision => '视觉';

  @override
  String get composerNone => '无';

  @override
  String get composerOrchestration => '编排';

  @override
  String get composerSubagents => 'SubAgents';

  @override
  String get composerOrchestrationComponents => '协作配置';

  @override
  String get composerSessionOnly => '配置仅作用于当前对话';

  @override
  String get composerRuntimeCore => 'Harness';

  @override
  String get composerRuntimeCoreLocked => '当前对话的 Harness 已锁定';

  @override
  String get composerMainAgent => '配置';

  @override
  String get composerMainAgentPrompt => '提示词';

  @override
  String get composerBuiltinMainAgentPrompt => '跟随 Agent 内置提示词';

  @override
  String get composerMcpDisabledHint => '关闭后当前对话不再调用该服务器工具';

  @override
  String get composerNoSwitchableAgent => '当前对话未提供可切换的 Agent';

  @override
  String get composerNoSwitchableModel => '当前方案未配置可切换模型';

  @override
  String get composerNoReasoningOptions => '当前方案未配置推理强度';

  @override
  String get composerNoOrchestrationResources => '暂无可用协作配置';

  @override
  String get composerNoMcpServers => '未配置 MCP 服务器';

  @override
  String get composerNoSkills => '当前项目没有可用 Skills';

  @override
  String get composerSkillsHint => '按需启用当前项目可用的 Skills';

  @override
  String composerProjectSkill(Object layout) {
    return '项目 · $layout';
  }

  @override
  String composerUserSkill(Object layout) {
    return '用户 · $layout';
  }

  @override
  String get composerNotEnabled => '未启用';

  @override
  String get composerModelCandidatesHint => '仅显示当前方案 Provider 的可选模型';

  @override
  String get composerModelLocked => '当前对话不可切换模型';

  @override
  String get composerModelLoadFailed => '可选模型加载失败';

  @override
  String get composerReasoningUnsupported => '当前模型不支持推理';

  @override
  String get composerSessionReasoningOnly => '仅影响当前对话';

  @override
  String get composerSelectOrchestration => '选择编排';

  @override
  String get composerSelectOrchestrationSelection => '选择协作配置';

  @override
  String composerOrchestrationSummary(Object summary) {
    return '编排 $summary';
  }

  @override
  String get composerSessionSubagentsReadOnly => '上次收到的会话角色，仅供查看。';

  @override
  String get composerSubagentDraftChooseProject => '选择项目后，即可为此草稿配置 SubAgents。';

  @override
  String get composerSubagentDraftOnly => '仅用于此草稿，不会修改项目默认设置。';

  @override
  String get composerSubagentDraftSaved => '已保存到此草稿，将在它的首条消息中应用。';

  @override
  String get composerSubagentDraftRestore => '恢复项目默认';

  @override
  String get composerSubagentDraftReview => '项目默认、角色或主模型已变化。请核对选择后重新保存。';

  @override
  String get composerSubagentDisconnected => '连接桌面端后可配置子代理。';

  @override
  String get composerSubagentLoadFailed => '无法从桌面读取子代理配置。';

  @override
  String get composerSubagentUpgradeHost => '更新桌面端后，可在这里配置子代理。';

  @override
  String get composerSubagentHarnessManaged => '此 Harness 自行管理角色，不能在这里配置。';

  @override
  String get composerSubagentWaitForIdle => '请等当前回合结束后再编辑。';

  @override
  String get composerSubagentCodexReadOnly =>
      '这个 Codex 会话暂时无法重载角色。请等会话空闲，或在新会话中设置。';

  @override
  String get composerSubagentSavedNextTurn => '已保存，Codex 将在下一次可派发时应用。';

  @override
  String get composerSubagentPendingCodex => '已保存的改动等待下一次可派发时应用。';

  @override
  String get composerSubagentApplyFailed => 'Codex 未能应用已保存的配置。';

  @override
  String get composerSubagentSaved => '已保存到本会话。';

  @override
  String get composerSubagentSaveFailed => '桌面端未保存改动，请检查选择后重试。';

  @override
  String get composerSubagentSaveConflict => '桌面端配置已有更新。请确认新配置后再修改。';

  @override
  String get composerSubagentSaveUncertain => '无法确认是否保存成功。请重新从桌面读取后再编辑。';

  @override
  String get composerSubagentNoAvailableRoles => '本会话没有可配置的角色。';

  @override
  String get composerSubagentLoginCatalogLoading =>
      '当前 Codex Login 账号的模型列表尚未加载，可刷新或选择跟随主模型。';

  @override
  String composerSubagentLoadOauth(String account) {
    return '载入 $account 的模型';
  }

  @override
  String get composerSubagentRestore => '恢复上次已应用的配置';

  @override
  String get composerSubagentFollowMain => '跟随主模型';

  @override
  String get composerSubagentModel => '子代理模型';

  @override
  String get composerSubagentModelDefault => '模型默认';

  @override
  String get composerSubagentDisableShell => '禁止此角色使用 Shell';

  @override
  String get composerSubagentCodexBuiltin => 'Codex 内置';

  @override
  String get composerSubagentRemovedRole => '已移除的角色';

  @override
  String get composerSubagentMinimal => '最少';

  @override
  String get composerSubagentClaudeContext =>
      'Claude 要求主模型、子模型和全局上下文上限均至少为 100k tokens。';

  @override
  String get composerSubagentLoginAccount => '请选择此会话当前 Codex Login 账号的模型。';

  @override
  String get composerSubagentEffortUnavailable => '请选择此模型明确支持的推理档位。';

  @override
  String get composerSubagentRouteUnavailable => '这条线路不可用，请重选或取消勾选。';

  @override
  String get composerAgents => '代理';

  @override
  String get composerContext => '上下文';

  @override
  String get followUpReorder => '拖动调整消息顺序';

  @override
  String get followUpGuide => '引导';

  @override
  String get followUpToTodo => '迁到待办';

  @override
  String get followUpMovedToTodo => '已迁到待办，并移出发送队列。';

  @override
  String get followUpMerge => '合并';

  @override
  String get followUpMergeQueue => '排队';

  @override
  String get followUpMergeSplit => '拆分';

  @override
  String get followUpMergeSplitFull => '拆回独立排队';

  @override
  String get followUpMergeRemoveItem => '移出合并包';

  @override
  String followUpMergeSelected(int selected, int total) {
    return '已选 $selected/$total 条';
  }

  @override
  String get followUpMergeNotePlaceholder => '可选：补充一句总说明，留空直接合并';

  @override
  String followUpMergeBadge(int count) {
    return '合并 $count 条';
  }

  @override
  String followUpMergeBubbleTitle(int count) {
    return '合并 · $count 条';
  }

  @override
  String get followUpEdit => '修改';

  @override
  String get followUpEditing => '正在编辑';

  @override
  String get followUpQueuePaused => '排队已暂停';

  @override
  String get followUpQueuePausedEditing => '排队已暂停，完成编辑后继续发送';

  @override
  String followUpQueueActive(Object count) {
    return '$count条消息正在排队';
  }

  @override
  String get followUpQueuePause => '暂停';

  @override
  String get followUpQueueResume => '继续';

  @override
  String get followUpDeleting => '删除中…';

  @override
  String get followUpQueuedGuidance => '已排队的引导消息';

  @override
  String followUpImages(Object count) {
    return '$count 张图片';
  }

  @override
  String get followUpEmptyGuidance => '空引导消息';

  @override
  String subagentElapsed(Object duration) {
    return '用时 $duration';
  }

  @override
  String get bashApprovalRememberPrefix => '是，且对于以后续内容开头的命令不再询问 ';

  @override
  String get mcpApprovalRememberTool => '允许此工具，下次不再询问（此电脑所有对话） ';

  @override
  String get bashApprovalDenyAdjust => '否，请告知 Mori 如何调整';

  @override
  String projectMoreThreads(Object count) {
    return '还有 $count 条';
  }

  @override
  String get projectAwaitingApproval => '待批准';

  @override
  String get activityThinkingLabel => '思考';

  @override
  String get activitySubagentFallback => '子 Agent';

  @override
  String get threadNpmScripts => 'npm scripts';

  @override
  String get composerAgent => 'Harness';

  @override
  String get composerMcp => 'MCP';

  @override
  String get composerIntegrations => '集成';

  @override
  String get composerIntegrationsHint => '在 Desktop 完成全局配置后，可为当前对话开启集成';

  @override
  String get composerIntegrationsLoadFailed => '无法从 Desktop 加载集成';

  @override
  String get composerNoIntegrations => 'Desktop 没有可用的集成';

  @override
  String get composerBrowser => '浏览器';

  @override
  String get composerVideoGeneration => '视频生成';

  @override
  String get composerImageGeneration => '创意绘画';

  @override
  String get composerComputerUse => '电脑操作';

  @override
  String get composerSkills => 'Skills';

  @override
  String get composerPlanMode => 'Plan Mode';

  @override
  String get composerBashReview => 'Bash Review';

  @override
  String get errorInvalidServerScheme => 'Supabase 地址必须使用 HTTP 或 HTTPS。';

  @override
  String get errorDeviceCredentialsRequired => '缺少设备凭据。';

  @override
  String get errorQuickPairQrOutdated =>
      '二维码缺少项目地址或授权信息，请使用最新版 Desktop 生成新的二维码。';

  @override
  String get errorServerUnreachable => '无法访问服务器，请检查地址与网络。';

  @override
  String get errorWebSocketDisconnected => 'Realtime 通道尚未连接。';

  @override
  String get errorRpcTimeout => 'Desktop 请求超时。';

  @override
  String get errorServerUrlRequired => '请先配置 Supabase 项目 URL。';

  @override
  String get errorAnonKeyRequired => '请填写 Supabase anon key。';

  @override
  String get errorBindingRequired => '请先与 Desktop 配对后再打开 Realtime 通道。';

  @override
  String get errorConnectionAborted => '连接已取消。';

  @override
  String get errorWebSocketTimeout => 'Realtime 连接超时。';

  @override
  String get errorRpcFailed => 'Desktop 请求失败。';

  @override
  String get errorDeviceCredentialsMissing => '缺少设备凭据。';

  @override
  String get errorServerOutdated =>
      '无法完成扫码绑定：云端未部署 pairing-join，或二维码已过期。请部署 Edge Functions 后，在 Desktop 重新生成二维码。';

  @override
  String errorHttpRequestFailed(Object status) {
    return '请求失败，HTTP $status。';
  }

  @override
  String get errorNetworkRequestFailed => '网络请求失败。';

  @override
  String get errorInvalidPairQr => '无效的配对二维码。';

  @override
  String get authNetwork => '无法连接服务端，请检查网络后重试。';

  @override
  String get authDeviceInactive => '设备已在服务端注销或禁用，请重新配置连接。';

  @override
  String get authAccountUnusable => '账号已停用，请联系管理员。';

  @override
  String get authRelogin => '登录已失效，请重新登录。';

  @override
  String get authUnknown => '连接失败，请稍后重试。';

  @override
  String signOutCleanupFailed(Object message) {
    return '本地已退出，但服务端注销未完成：$message';
  }

  @override
  String get speechPermissionDenied => '需要麦克风权限才能使用云端语音识别';

  @override
  String get speechUnavailable => '当前设备无法使用云端语音识别';

  @override
  String get speechBusy => '上一段云端语音识别仍在进行';

  @override
  String get speechNetworkUnavailable => '云端语音识别服务暂时不可用';

  @override
  String get speechRecognitionFailed => '云端语音识别失败';

  @override
  String get asrDesktopOffline => '连接的 Desktop 当前离线';

  @override
  String get asrNotConfigured => '请先在 Desktop 配置云端语音识别 API 密钥';

  @override
  String get asrCancelled => '语音识别已取消';

  @override
  String get asrTimeout => '云端语音识别请求超时';

  @override
  String get asrAudioTooLarge => '录音超过 10 MB 限制';

  @override
  String get asrMissingConfig => '缺少云端语音识别配置';

  @override
  String get asrAuthFailed => '云端语音识别鉴权失败';

  @override
  String get asrRateLimited => '云端语音识别请求过于频繁';

  @override
  String get asrInvalidResponse => '云端语音识别返回格式无效';

  @override
  String get asrNetwork => '云端语音识别请求失败';

  @override
  String get landingOpenProject => '打开一个项目开始编码';

  @override
  String get landingHomePrompt => '你在忙什么？';

  @override
  String landingProjectPrompt(Object name) {
    return '我们应该在 $name 中构建什么？';
  }

  @override
  String get composerLandingPlaceholder => '尽管问';

  @override
  String get composerDraftRecoveryPending => '上次请求未启动，待恢复的内容尚未填入输入框。';

  @override
  String get composerDraftRecoveryLoadFailed => '无法检查上次未启动请求的待恢复内容。';

  @override
  String get threadFollowUpRefreshFailed => '无法刷新排队中的后续消息。';

  @override
  String get composerRestoreDraft => '恢复内容';

  @override
  String get threadProjectionNoPcSelected => '未选择 PC，无法请求投影详情';

  @override
  String get threadEarlierHistoryLoadFailed => '加载更早的对话记录失败，请在顶部再次下拉重试';

  @override
  String get modelCascadeSearchHint => '搜索服务商或模型…';

  @override
  String get composerMainModelPickerTitle => '选择主模型';

  @override
  String get composerMainModelPickerProvider => '供应商';

  @override
  String get composerMainModelPickerSelectAccount => '先选择账号';

  @override
  String get composerMainModelPickerNoAccounts => '没有可用账号';

  @override
  String get composerMainModel => '主模型';

  @override
  String get composerSelectModel => '选择模型';

  @override
  String get composerThinkingEffort => '思考强度';

  @override
  String get composerSelectThinkingEffort => '选择思考强度';

  @override
  String get modelCascadeNoMatch => '没有匹配的模型';

  @override
  String get modelCascadeEmpty => '暂无可用模型';

  @override
  String get modelCascadeVendorOther => '其他';

  @override
  String get markdownMermaidRenderError => 'Mermaid 图表渲染失败';

  @override
  String get markdownMermaidExpand => '放大查看';

  @override
  String get markdownMermaidClosePreview => '关闭预览';

  @override
  String get markdownMermaidOpenPreview => '显示预览';

  @override
  String get markdownHtmlCardTitle => 'HTML 页面';

  @override
  String markdownHtmlLineCount(int count) {
    return '$count 行';
  }

  @override
  String get markdownHtmlOpenPreview => '打开 HTML 预览';

  @override
  String get markdownHtmlPreviewTitle => 'HTML 预览';

  @override
  String get markdownTableExpand => '放大查看';

  @override
  String get markdownTableLabel => 'table';

  @override
  String get markdownTableRotateLandscape => '横向查看';

  @override
  String get markdownTableRotatePortrait => '竖向查看';

  @override
  String get composerApprovalModel => '审批模型';

  @override
  String get composerApprovalModelHint => '请选择用于自动审批的聊天模型。模型可按需查看工作区文件。';

  @override
  String get composerApprovalModelManualFallback => '未配置时无法启用自动审批';

  @override
  String get composerApprovalModelNeedsMainAgent => '请先配置主 Agent，再选择审批模型';

  @override
  String get composerApprovalModelHintAcp => '请选择用于自动审批的聊天模型。模型可按需查看工作区文件。';

  @override
  String get schedulingContent => '内容';

  @override
  String get schedulingTiming => '执行时间';

  @override
  String get schedulingAdvanced => '高级设置';

  @override
  String get schedulingImageLimit => '最多添加 20 张图片。';

  @override
  String get schedulingTitle => '定时任务';

  @override
  String get schedulingMessages => '定时消息';

  @override
  String get schedulingNewTask => '新建定时任务';

  @override
  String get schedulingNewMessage => '添加定时消息';

  @override
  String get schedulingEdit => '编辑安排';

  @override
  String get schedulingEmpty => '暂无定时安排';

  @override
  String get schedulingHint => '由已连接的电脑执行，Mori 需保持运行且电脑处于唤醒状态。';

  @override
  String get schedulingTaskHint => '每次在新对话运行，请填写完整背景和预期结果。';

  @override
  String get schedulingMessageHint => '到时间后发送到当前对话；对话忙碌时等待当前轮结束。';

  @override
  String get schedulingName => '名称';

  @override
  String get schedulingOptionalName => '名称（可选，默认使用正文首行）';

  @override
  String get schedulingPrompt => '指令 / 消息正文';

  @override
  String get schedulingWorkspace => '项目目录';

  @override
  String get schedulingOtherProject => '其他目录';

  @override
  String get schedulingRuntime => '运行配置与模型';

  @override
  String get schedulingTrigger => '重复规则';

  @override
  String get schedulingOnce => '一次性';

  @override
  String get schedulingInterval => '固定间隔';

  @override
  String get schedulingCron => 'Cron';

  @override
  String get schedulingDelay => '延迟发送';

  @override
  String get schedulingAt => '指定时间';

  @override
  String get schedulingDelayMinutes => '延迟（分钟）';

  @override
  String get schedulingIntervalMinutes => '重复间隔（分钟）';

  @override
  String get schedulingLocalTime => '首次执行时间（手机本地时区）';

  @override
  String get schedulingCronExpression => 'Cron（分 时 日 月 周）';

  @override
  String get schedulingTimezone => 'IANA 时区，例如 Asia/Shanghai';

  @override
  String get schedulingCatchUp => '错过后允许补跑（分钟，0–1440）';

  @override
  String get schedulingPreview => '未来 5 次执行';

  @override
  String get schedulingEnabled => '已启用';

  @override
  String get schedulingPaused => '已暂停 / 到期';

  @override
  String get schedulingPause => '暂停';

  @override
  String get schedulingResume => '启用';

  @override
  String get schedulingRunNow => '立即执行';

  @override
  String get schedulingSendNow => '立即发送';

  @override
  String get schedulingHistory => '执行记录';

  @override
  String get schedulingNoHistory => '暂无执行记录';

  @override
  String get schedulingNext => '下次执行';

  @override
  String get schedulingOpenThread => '打开对话';

  @override
  String get schedulingDeleteConfirm => '删除此安排？已经开始的对话会继续运行。';

  @override
  String get schedulingRunConfirm => '现在执行此安排？一次性安排执行后将消耗原定时间。';

  @override
  String get schedulingExpired => '一次性安排已过期，请编辑并设置新的未来时间。';

  @override
  String get schedulingRequired => '请填写正文、有效时间以及任务名称和项目目录。';

  @override
  String get schedulingConfigRequired => '请选择完整的运行配置和明确的模型。';

  @override
  String get schedulingPending => '等待执行';

  @override
  String get schedulingDispatching => '正在启动';

  @override
  String get schedulingRunning => '执行中';

  @override
  String get schedulingWaitingUser => '等待用户处理';

  @override
  String get schedulingCompleted => '已完成';

  @override
  String get schedulingFailed => '失败';

  @override
  String get schedulingSkipped => '已跳过';

  @override
  String get schedulingUnknown => '状态不确定';

  @override
  String get schedulingCancelled => '已取消';

  @override
  String get schedulingLoadFailed => '无法加载定时安排';

  @override
  String get schedulingSaved => '已保存定时安排';

  @override
  String get todosTitle => '待办';

  @override
  String get todosSubtitle => '记下想法，让下一步更清晰。';

  @override
  String get todosAdd => '新建待办';

  @override
  String get todosEdit => '编辑待办';

  @override
  String get todosAllProjects => '全部项目';

  @override
  String get todosProject => '选择项目';

  @override
  String get todosSearchProjects => '搜索项目名称或路径';

  @override
  String get todosSearch => '搜索待办或项目';

  @override
  String get todosPending => '未完成';

  @override
  String get todosNotStarted => '未开始';

  @override
  String get todosInProgress => '进行中';

  @override
  String get todosCompleted => '已完成';

  @override
  String get todosMarkComplete => '标记完成';

  @override
  String get todosMarkPending => '恢复为未完成';

  @override
  String get todosEmpty => '给下一步留个位置';

  @override
  String get todosEmptyHint => '把想法、问题或截图存进待办，准备好后再带入会话。';

  @override
  String get todosNoResults => '没有匹配的待办';

  @override
  String get todosNoResultsHint => '试试其他关键词，或切换项目。';

  @override
  String get todosNoPending => '当前没有未完成待办';

  @override
  String get todosNoProjects => '没有可选项目，请先在会话页打开项目。';

  @override
  String get todosInputHint => '记下想做的事，也可以添加截图…';

  @override
  String get todosImagesHint => '最多 5 张图片，每张不超过 5 MB';

  @override
  String get todosAddImage => '添加图片';

  @override
  String get todosRemoveImage => '移除图片';

  @override
  String get todosPreviewImage => '查看图片';

  @override
  String get todosImageInvalid => '请选择有效的 PNG、JPEG、GIF 或 WebP 图片。';

  @override
  String get todosImageTooLarge => '图片不能超过 5 MB。';

  @override
  String get todosImageLimit => '最多只能添加 5 张图片。';

  @override
  String get todosSaved => '待办已保存';

  @override
  String get todosDeleted => '待办已删除';

  @override
  String get todosUndo => '撤销';

  @override
  String get todosMore => '待办操作';

  @override
  String get todosCompose => '带入会话';

  @override
  String get todosNewConversation => '新建会话';

  @override
  String get todosComposeHint => '以 @待办 引用带入输入框，确认发送后，Agent 会读取最新待办。';

  @override
  String get todosSearchThreads => '搜索此项目的会话';

  @override
  String get todosLoadFailed => '无法加载待办';

  @override
  String get todosConflict => '这条待办已在另一端修改。请保留当前内容，关闭编辑后重新打开再保存。';

  @override
  String get todosMissing => '这条待办或图片已被删除，请刷新列表。';

  @override
  String get todosUpgrade => '当前电脑版本不支持远程待办，请升级电脑端 Mori。';

  @override
  String get todosDiscardTitle => '放弃本次编辑？';

  @override
  String get todosDiscardHint => '尚未保存的内容将丢失。';

  @override
  String get todosDiscard => '放弃编辑';

  @override
  String get todosTextLimit => '待办文字不能超过 100000 个字符。';

  @override
  String get codexQuotaTab => '额度';

  @override
  String get codexQuotaTitle => 'ChatGPT Login 账号额度';

  @override
  String codexQuotaCurrentAccount(String name) {
    return '此会话账号：$name';
  }

  @override
  String codexQuotaRemaining(String percent) {
    return '剩余 $percent%';
  }

  @override
  String codexQuotaDays(String count) {
    return '$count 天额度';
  }

  @override
  String codexQuotaHours(String count) {
    return '$count 小时额度';
  }

  @override
  String codexQuotaResetsAt(String time) {
    return '将于 $time 重置';
  }

  @override
  String codexQuotaResetCount(String count) {
    return '可用重置：$count 次';
  }

  @override
  String codexQuotaResetExpiresAt(int count, String time) {
    return '$count 张 · 有效期至 $time';
  }

  @override
  String codexQuotaResetNeverExpires(int count) {
    return '$count 张 · 不过期';
  }

  @override
  String codexQuotaResetExpiryUnknown(int count) {
    return '$count 张 · 有效期未知';
  }

  @override
  String get codexQuotaResetCreditsUnknown => '暂无重置卡数量';

  @override
  String get codexQuotaNoCredit => '当前账号没有可用重置次数';

  @override
  String get codexQuotaNothingToReset => '当前没有可重置的额度窗口';

  @override
  String get codexQuotaSwitching => '正在切换账号，切换完成后可使用重置';

  @override
  String get codexQuotaSwitchAccount => '切换账号';

  @override
  String get codexQuotaUseReset => '使用重置';

  @override
  String get codexQuotaRefresh => '刷新额度';

  @override
  String get codexQuotaLoading => '正在读取账号额度…';

  @override
  String get codexQuotaIdle => '暂无额度数据';

  @override
  String get codexQuotaNoAccount => '尚未选择已登录的 Codex 账号';

  @override
  String get codexQuotaSwitchDescription => '选择还有额度的已登录账号。切换前会重新检查额度。';

  @override
  String get codexQuotaNoCandidates => '没有其他已登录账号';

  @override
  String get codexQuotaSearch => '搜索账号';

  @override
  String get codexQuotaNoResults => '没有匹配的账号';

  @override
  String get codexQuotaUnavailable => '账号不可用或额度已用完，请刷新后选择其他账号';

  @override
  String get codexQuotaUnknown => '尚无额度数据，请先刷新';

  @override
  String get codexQuotaExhausted => '暂无可用额度';

  @override
  String get codexQuotaDisconnected => '电脑未连接，无法读取额度';

  @override
  String get codexQuotaRemoved => '当前使用账号已移除，请刷新';

  @override
  String get codexQuotaResetSuccess => '额度已重置';

  @override
  String codexQuotaUpdatedAt(String time) {
    return '更新于 $time';
  }

  @override
  String get codexQuotaBack => '返回额度';

  @override
  String get composerReferencesChoose => '引用上下文';

  @override
  String get composerReferencesAll => '全部';

  @override
  String get composerReferencesSsh => 'SSH 书签';

  @override
  String get composerReferencesWeb => '网页';

  @override
  String get composerReferencesConversation => '会话';

  @override
  String get composerReferencesLoading => '正在搜索…';

  @override
  String get composerReferencesEmpty => '没有匹配的引用，试试其他名称或分类';

  @override
  String get composerReferencesDisconnected => '请先连接桌面端，再选择引用';

  @override
  String get composerReferencesMore => '继续输入名称，缩小搜索范围';

  @override
  String get composerReferencesHint => 'SSH、网页、会话和工具';

  @override
  String get composerReferencesSpeech => '语音生成';

  @override
  String get imagePreviewTitle => '图片预览';

  @override
  String get imageGalleryTitle => '媒体库';

  @override
  String get imageSaveToPhotos => '保存到相册';

  @override
  String get imageSaving => '正在保存…';

  @override
  String get imageSavedToPhotos => '已保存到相册';

  @override
  String get imageSavePermissionDenied => '没有相册写入权限，请在系统设置中允许保存照片后重试。';

  @override
  String get imageSaveNotEnoughSpace => '设备空间不足，请清理空间后重试。';

  @override
  String get imageSaveUnsupported => '系统相册不支持这张图片的格式。';

  @override
  String get imageSaveUnavailable => '相册保存服务不可用，请重新启动应用后重试。';

  @override
  String get imageSaveFailed => '图片未能保存到相册，请重试。';

  @override
  String get imageCopy => '复制';

  @override
  String get imageCopying => '正在复制…';

  @override
  String get imageCopied => '已复制';

  @override
  String get imageCopyFailed => '图片复制失败，请重试。';

  @override
  String get imageCopyUnsupported => '暂不支持复制这种图片格式。';

  @override
  String get imageCopyUnavailable => '图片复制服务不可用，请重新启动应用后重试。';

  @override
  String get desktopDisplayTitle => '电脑屏幕与锁屏';

  @override
  String get desktopPreventAutoLock => '阻止自动锁屏';

  @override
  String get desktopDimScreen => '亮度调至最低';

  @override
  String get desktopAutoLockPrevented => '已阻止自动锁屏';

  @override
  String get desktopAutoLockAllowed => '未阻止自动锁屏';

  @override
  String get desktopScreenDimmed => '已确认处于最低亮度';

  @override
  String get desktopScreenNotDimmed => '当前未处于最低亮度，可重新开启';

  @override
  String get desktopDisplayUnknown => '当前状态未确认';

  @override
  String get desktopDisplayPatrol => '巡查';

  @override
  String get desktopDisplayPatrolHint => '此页在前台时，每 5 秒检查电脑状态';

  @override
  String get desktopDisplayHint =>
      '控制当前连接的电脑。巡查只更新实际状态；亮度被其他操作恢复后，可重新开启最低亮度。手动锁屏和合盖仍然有效。';

  @override
  String desktopDisplayCheckedAt(String time) {
    return '最近确认：$time';
  }

  @override
  String get desktopDisplayRestorePending => '有屏幕等待恢复亮度，请连接屏幕后关闭最低亮度重试';

  @override
  String get desktopDisplayUnsupported => '不支持亮度控制';

  @override
  String get desktopDisplayUpgrade => '当前电脑版本不支持屏幕控制，请升级 Mori。';

  @override
  String get desktopDisplayDisabled => '已关闭';

  @override
  String get desktopDisplayTurnOff => '关闭此显示器';

  @override
  String get desktopDisplayTurnOn => '开启此显示器';

  @override
  String get desktopDisplayKeepOne => '至少需保留 1 块开启的显示器';

  @override
  String get desktopConnectedDisplays => '已连接显示器';

  @override
  String desktopInternalDisplay(int number) {
    return '内建显示器 $number';
  }

  @override
  String desktopExternalDisplay(int number) {
    return '外接显示器 $number';
  }

  @override
  String get approvalClarificationTitle => '回答问题';

  @override
  String get approvalPlanExecutionOptions => '更多计划执行选项';

  @override
  String get approvalPlanScheduleExecution => '指定时间执行';

  @override
  String get approvalPlanExecuteInNewSession => '添加到新会话';

  @override
  String get approvalPlanDelegateTitle => '指定子 Agent 执行';

  @override
  String get approvalPlanDelegateReadOnly => '只读子 Agent，无法执行计划';

  @override
  String get approvalPlanDelegateMessage => '给子 Agent 的补充说明（可选）';

  @override
  String get approvalPlanDelegateMessageHint => '例如：先补充测试，再实现接口……';

  @override
  String get approvalPlanScheduleHint =>
      '到点后在当前会话中执行这份计划。可在定时消息中修改时间或取消；若计划或会话内容变更，需要重新设置。';

  @override
  String get approvalPlanChanged => '计划已更新或已处理，请重新打开当前计划。';

  @override
  String get approvalPlanWorkLocationRequired => '来源会话的工作位置尚未就绪，请先选择可用的工作位置。';

  @override
  String approvalPlanReferenceLabel(int version) {
    return '计划 v$version';
  }

  @override
  String get conversationShare => '分享会话';

  @override
  String get conversationShareHint =>
      '将当前消息和媒体副本发布为可通过链接访问的快照。持有链接的人都能查看，请确认内容适合分享。';

  @override
  String get conversationShareCreate => '生成分享链接';

  @override
  String get conversationShareExpires => '过期时间';

  @override
  String get conversationShareCopy => '复制链接';

  @override
  String get conversationSharePreview => '预览分享';

  @override
  String get conversationFork => '分叉会话';

  @override
  String get conversationForkHint =>
      '从这条消息创建独立会话，并将此条消息的文字和图片放入新草稿。工作目录保持相同，文件不会回滚。';

  @override
  String get conversationOpen => '打开会话';

  @override
  String get conversationMissing => '会话已删除或不可用';

  @override
  String get conversationMessageMissing => '原消息已删除或不在当前历史中';

  @override
  String get conversationMediaDelete => '删除媒体记录';

  @override
  String get conversationMediaDeleteHint => '删除后，此媒体将从会话产物中移除。';

  @override
  String get conversationPlanLinks => '计划与执行会话';

  @override
  String get conversationPlanSource => '来源计划';

  @override
  String get conversationPlanExecution => '执行会话';

  @override
  String get conversationTodoHistory => '转入记录';

  @override
  String get conversationOpenDraft => '打开草稿';

  @override
  String get conversationHistoryError => '产物记录加载失败';

  @override
  String get conversationWechat => '微信完工通知';

  @override
  String get conversationWechatHint =>
      '此会话完成时通过已绑定的微信通知。需要先在电脑端连接微信，并向 Mori 发过消息。';

  @override
  String get usageTitle => '用量与费用';

  @override
  String get usageOverview => '总览';

  @override
  String get usageAccountHistory => '账号历史';

  @override
  String get usagePeriod5h => '5 小时';

  @override
  String get usagePeriodDay => '日';

  @override
  String get usagePeriodWeek => '周';

  @override
  String get usagePeriodMonth => '月';

  @override
  String get usagePeriodAll => '全部';

  @override
  String get usageEstimatedCost => '估算费用（USD）';

  @override
  String get usageUnpriced => '未计价记录';

  @override
  String get usageRecordingFailures => '记录失败次数';

  @override
  String get usageTokenDetails => 'Token 明细';

  @override
  String get usageTotalTokens => '总 Tokens';

  @override
  String get usageRecords => '请求记录';

  @override
  String get usageInput => '输入 Tokens';

  @override
  String get usageOutput => '输出 Tokens';

  @override
  String get usageCacheRead => '缓存读取';

  @override
  String get usageCacheWrite => '缓存写入';

  @override
  String get usageReasoning => '推理 Tokens（已含于输出）';

  @override
  String get usageTrackingSince => '开始记录于';

  @override
  String get usageTimeZone => '统计时区';

  @override
  String get usageEmpty => '此时间范围内没有用量记录';

  @override
  String get usageOlder => '加载更早记录';

  @override
  String get usagePrevious => '上一时段';

  @override
  String get usageNext => '下一时段';

  @override
  String get usageAccount => '账号或供应商';

  @override
  String get usageAllProviders => '所有供应商';

  @override
  String get usageAllModels => '所有模型';

  @override
  String get usageChatgptLogin => 'ChatGPT Login';

  @override
  String get usageChatgptOauth => 'ChatGPT OAuth';

  @override
  String get usageCustomProvider => '自定义供应商';

  @override
  String get usageUnknownAccount => '当前没有可用账号';

  @override
  String get conversationSearchLoadingError => '搜索数据加载失败';

  @override
  String get schedulingInterrupted => '已中断';

  @override
  String get conversationDraftMissing => '原草稿已发送、清空或删除';

  @override
  String get multiAgentsTitle => 'Multi-Agents 协作';

  @override
  String get multiAgentsFlowTitle => 'Multi-Agents 协作流程';

  @override
  String get multiAgentsNeedsAttention => '需处理';

  @override
  String multiAgentsExecutionSessionsCount(int count) {
    return '$count 个执行会话';
  }

  @override
  String get multiAgentsStatusPlanning => '待拆分';

  @override
  String get multiAgentsStatusRunning => '执行中';

  @override
  String get multiAgentsStatusAwaitingReview => '待主代理验收';

  @override
  String get multiAgentsStatusAwaitingPlan => '等待审批';

  @override
  String get multiAgentsStatusCompleted => '已验收';

  @override
  String get multiAgentsStatusPaused => '已暂停';

  @override
  String get multiAgentsStatusStopping => '停止中';

  @override
  String get multiAgentsStatusCancelled => '已停止';

  @override
  String get multiAgentsStatusInterrupted => '已中断';

  @override
  String get multiAgentsStatusQueued => '等待依赖';

  @override
  String get multiAgentsStatusSucceeded => '已完成';

  @override
  String get multiAgentsStatusFailed => '失败';

  @override
  String get multiAgentsStatusBlocked => '阻塞';

  @override
  String get multiAgentsMainCoordinator => '主代理协调';

  @override
  String get multiAgentsConvergenceGate => '汇聚验收';

  @override
  String get multiAgentsAwaitingDispatch => '待派发';

  @override
  String get multiAgentsNativeSubagentShort => '原生子代理';

  @override
  String multiAgentsReassignedCount(int count) {
    return '已重派 $count';
  }

  @override
  String get multiAgentsHideReassigned => '隐藏已重派';

  @override
  String get multiAgentsOpenFlowDetails => '全部详情';

  @override
  String get multiAgentsTapNodeHint => '点击节点查看详情或跳转会话';

  @override
  String get multiAgentsBranchLabel => '分支';

  @override
  String get multiAgentsAutoSelectAccount => '自动选择账号';

  @override
  String multiAgentsPlanVersion(int version) {
    return '计划 v$version';
  }

  @override
  String get multiAgentsAgentRequest => 'Agent 请求';

  @override
  String multiAgentsCompletedProgress(int completed, int total) {
    return '已完成 $completed / $total';
  }

  @override
  String multiAgentsFilterAll(int count) {
    return '全部 ($count)';
  }

  @override
  String multiAgentsFilterActive(int count) {
    return '进行/排队 ($count)';
  }

  @override
  String multiAgentsFilterIssues(int count) {
    return '需处理 ($count)';
  }

  @override
  String multiAgentsFilterDone(int count) {
    return '已完成 ($count)';
  }

  @override
  String get multiAgentsOpenSession => '会话';

  @override
  String get multiAgentsCurrentSession => '当前会话';

  @override
  String get multiAgentsBackToParent => '主会话';

  @override
  String multiAgentsMembersBadge(int current, int total) {
    return '成员 $current/$total';
  }

  @override
  String multiAgentsAttemptCount(int attempt) {
    return '第 $attempt 次';
  }

  @override
  String get multiAgentsIntegrated => '已集成';

  @override
  String get multiAgentsManuallyIntegrated => '已手动集成';

  @override
  String get multiAgentsDependencies => '依赖';

  @override
  String get multiAgentsTaskCriteria => '任务与验收标准';

  @override
  String get multiAgentsExecutionResult => '执行结果';

  @override
  String multiAgentsPreviousAttempts(int count) {
    return '历史尝试 ($count)';
  }

  @override
  String get multiAgentsScopeLabel => '范围：';

  @override
  String get multiAgentsAcceptanceLabel => '验收：';

  @override
  String get multiAgentsReviewLabel => '验收结论：';

  @override
  String get multiAgentsIntegrationConflict => '集成冲突：';

  @override
  String get multiAgentsManualIntegration => '手动集成：';

  @override
  String get multiAgentsWaitingForTasks => '等待主代理拆分并派发任务…';

  @override
  String multiAgentsNativeProgress(String members) {
    return '原生子代理：$members';
  }

  @override
  String get multiAgentsPauseDispatch => '暂停派发';

  @override
  String get multiAgentsResumeScheduling => '继续调度';

  @override
  String get multiAgentsStopAll => '停止全部';

  @override
  String get multiAgentsRetryStop => '重试停止';

  @override
  String get multiAgentsStopConfirmTitle => '停止全部 Multi-Agents 协作？';

  @override
  String get multiAgentsStopConfirmBody => '将停止所有运行中的成员会话并取消排队任务。';

  @override
  String get multiAgentsTaskPromptTitle => 'Multi-Agents 派发任务';

  @override
  String get multiAgentsTaskPromptShow => '展开完整派发指令';

  @override
  String get multiAgentsTaskPromptHide => '收起完整派发指令';

  @override
  String get multiAgentsPlanExecuteAction => '使用 Multi-Agents 协作执行';

  @override
  String get multiAgentsPlanPickerTitle => '选择 Multi-Agents 协作方案';

  @override
  String get multiAgentsPlanPickerEmpty => '暂无 Multi-Agents 配置，请先在桌面端创建。';

  @override
  String multiAgentsSessionSummary(int members, int limit) {
    return '独立会话模式 · $members 名成员 · 最大并发 $limit';
  }

  @override
  String multiAgentsNativeSummary(int members) {
    return '原生子代理模式 · $members 个角色';
  }

  @override
  String get multiAgentsMembersUnavailable => '部分原生子代理在当前会话不可用';

  @override
  String get multiAgentsLoadFailed => '无法加载 Multi-Agents 状态';

  @override
  String get grokQuotaTitle => 'Grok 账号额度';

  @override
  String get grokQuotaTotal => '月度总额度';

  @override
  String get grokQuotaAuto => 'Grok 模型';

  @override
  String get grokQuotaApi => '其他模型';

  @override
  String get grokQuotaNoAccount => '尚未分配 Grok 账号';

  @override
  String get grokQuotaLogin => '请在电脑端授权并启用 Grok 账号后再刷新额度。';

  @override
  String get grokQuotaUnavailable => 'Grok 暂无可用额度数据';

  @override
  String get grokQuotaTimeout => '查询 Grok 额度超时';

  @override
  String get grokQuotaFailed => '查询 Grok 额度失败';

  @override
  String get antigravityQuotaTitle => 'Antigravity 账号额度';

  @override
  String get antigravityQuotaWeekly => '每周额度';

  @override
  String get antigravityQuotaModelUnavailable => '当前模型暂无对应额度桶';

  @override
  String get antigravityQuotaOtherModels => '其他模型分组';

  @override
  String get liveActivityNotify => '需要确认或运行中断时提醒我';

  @override
  String get liveActivityNotifyCompletion => '任务完成时也提醒我';

  @override
  String get liveActivityUnavailable => '暂时无法使用实时活动。';

  @override
  String get liveActivityAutomatic => '自动显示灵动岛';

  @override
  String get liveActivityAutomaticSubtitle => '已配对的电脑开始任务时自动追踪，每次显示一个会话。';

  @override
  String get liveActivityStop => '停止实时活动';

  @override
  String get liveActivityStart => '启用自动追踪';

  @override
  String get liveActivityShowTitle => '在灵动岛和锁屏卡片显示会话标题';

  @override
  String get liveActivityLocal => '本机实时活动';

  @override
  String get liveActivityLocalSubtitle => 'Mori 在前台连着电脑时自动追踪。锁屏后状态可能过期。';

  @override
  String get liveActivityReplyPreview => '显示 Agent 回复预览';

  @override
  String get liveActivityReplyPreviewSubtitle => '任务完成后，在锁屏实时活动显示最终回复的前两行。';

  @override
  String get liveActivityAndroidLocal => '实时任务通知';

  @override
  String get liveActivityAndroidLocalSubtitle =>
      '运行任务时通过前台服务在锁屏与通知栏实时更新状态（Android 16+ 支持状态栏胶囊）。';

  @override
  String get liveActivityAndroidPermissionDenied => '请先允许 Mori 发送通知，再开启实时任务通知。';

  @override
  String get liveActivityAndroidPromotion => '状态栏实时胶囊';

  @override
  String get liveActivityAndroidPromotionAction => '去开启';

  @override
  String get liveActivityAndroidReplyPreviewSubtitle => '任务完成后，在结果通知中显示最终回复预览。';

  @override
  String get liveActivityAndroidStop => '停止实时通知';

  @override
  String get settingsAboutAndUpdates => '关于与更新';

  @override
  String get settingsCheckForUpdates => '检查更新';

  @override
  String get settingsCurrentVersion => '当前版本';

  @override
  String updateBadgeFound(String version) {
    return '发现 v$version';
  }

  @override
  String get updateStatusChecking => '检查中…';

  @override
  String get updateStatusUpToDate => '已是最新';

  @override
  String updateStatusDownloading(int percent) {
    return '下载中 $percent%';
  }

  @override
  String get updateStatusPatching => '合成中…';

  @override
  String get updateStatusReady => '待安装';

  @override
  String get updateSheetTitleAvailable => '发现 Mori 新版本';

  @override
  String get updateSheetTitlePreparing => '正在准备更新';

  @override
  String get updateSheetTitleReady => '更新已就绪';

  @override
  String get updateSheetTitlePermission => '需要安装权限';

  @override
  String updateChipPatch(String size) {
    return '增量补丁 · $size';
  }

  @override
  String updateChipPatchAbi(String abi) {
    return '$abi 差量包';
  }

  @override
  String updateChipFullApk(String abi, String size) {
    return '$abi 安装包 · $size';
  }

  @override
  String get updateNotesTitle => '更新内容';

  @override
  String get updateNotesEmpty => '包含稳定性与体验优化。';

  @override
  String get updateActionLater => '稍后';

  @override
  String updateActionUpdateNow(String size) {
    return '立即更新（$size）';
  }

  @override
  String updateActionRetry(String size) {
    return '重试（$size）';
  }

  @override
  String get updateActionBackground => '后台下载';

  @override
  String get updateActionCancel => '取消';

  @override
  String get updateActionInstallNow => '立即安装';

  @override
  String get updateActionOpenSettings => '去开启权限';

  @override
  String get updateStageDownloadingPatch => '正在下载增量补丁…';

  @override
  String get updateStagePatching => '正在合成新版安装包…';

  @override
  String get updateStageFallbackFull => '差量失败，正在切换完整安装包…';

  @override
  String get updateStageDownloadingFull => '正在下载完整安装包…';

  @override
  String get updateStageVerifying => '正在校验安装包完整性…';

  @override
  String get updateProgressFooter => '完成后自动校验并安装';

  @override
  String get updateReadyBanner => '安装包已通过 SHA-256 安全校验，点击即可安装。';

  @override
  String get updatePermissionBody =>
      'Android 需要开启「安装未知应用」权限才能安装 Mori 更新包。授权后返回此页面即可继续安装。';

  @override
  String get updateSnackUpToDate => '当前已是最新版本';

  @override
  String get updateErrorTimeout => '检查或下载更新超时，请稍后重试。';

  @override
  String get updateErrorNetwork => '无法连接到 GitHub 更新源，请检查网络。';

  @override
  String get updateErrorInvalidFeed => '更新信息格式异常，请稍后重试。';

  @override
  String get updateErrorUnsupportedAbi => '当前设备架构暂未提供适配安装包。';

  @override
  String get updateErrorDownloadFailed => '更新包下载失败，请稍后重试。';

  @override
  String get updateErrorVerificationFailed => '更新包完整性校验未通过，请重试。';

  @override
  String get updateErrorInstallFailed => '无法拉起系统安装器，请稍后重试。';

  @override
  String get updateErrorGeneric => '更新失败，请稍后重试。';

  @override
  String get quotaPoolTitle => '额度池';

  @override
  String get quotaPoolDescription => '推荐来自额度池，切换由你决定。';

  @override
  String get quotaPoolOutsideTitle => '未加入额度池';

  @override
  String get quotaPoolEmptyMembers => '暂无池内账号，可从下方加入。';

  @override
  String quotaPoolMemberCount(String count) {
    return '池内 $count 个账号';
  }

  @override
  String get quotaPoolNoAccounts => '暂无订阅账号，请先在桌面端添加。';

  @override
  String get quotaPoolReadFailed => '无法读取额度池，请检查桌面端连接后重试。';

  @override
  String get quotaPoolActionFailed => '暂时无法确认此次更改，请先核对最新账号状态再重试。';

  @override
  String get quotaPoolSelectionChanged => '账号或会话已变化，请重新核对推荐。';

  @override
  String get quotaPoolCurrent => '当前账号';

  @override
  String get quotaPoolRecommended => '推荐';

  @override
  String get quotaPoolIneligible => '不可用';

  @override
  String get quotaPoolCachedUnknown => '缓存额度，当前是否可用尚未确认。';

  @override
  String get quotaPoolQuotaBlocked => '额度不可用或已耗尽。';

  @override
  String get quotaPoolAdd => '加入额度池';

  @override
  String get quotaPoolRemove => '移出额度池';

  @override
  String get quotaPoolUseAccount => '使用此账号';

  @override
  String get quotaPoolWeekly => '每周';

  @override
  String get quotaPoolFiveHour => '5 小时';

  @override
  String get quotaPoolMonthly => '每月';

  @override
  String get quotaPoolOtherWindow => '其他额度';

  @override
  String quotaPoolWindowMinutes(String minutes) {
    return '$minutes 分钟窗口';
  }

  @override
  String quotaPoolRemainingCount(String count) {
    return '剩余 $count';
  }

  @override
  String get quotaPoolWindowUnknown => '未知';

  @override
  String quotaPoolSuggested(String name) {
    return '推荐账号：$name';
  }

  @override
  String quotaPoolSuggestedSwitch(String current, String target) {
    return '额度池建议从 $current 切换到 $target。';
  }

  @override
  String get quotaPoolBlockAssistant => '助理会话暂不支持切换账号，仍可管理额度池。';

  @override
  String get quotaPoolBlockBusy => '请等待当前会话结束后再切换。';

  @override
  String get quotaPoolBlockCodexApi => '当前 Codex 会话使用非登录路由，无法切换账号。';

  @override
  String get quotaPoolBlockAntigravity => '当前 Antigravity 会话暂不支持切换账号。';

  @override
  String quotaPoolBlockOtherHarness(String harness) {
    return '当前会话使用 $harness，可管理此额度池但不能切换。';
  }

  @override
  String get quotaPoolBlockUnavailable => '当前状态无法切换账号。';
}

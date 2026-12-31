// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get composerPersistentMode => 'Persistent mode';

  @override
  String get composerPersistentHint =>
      'Persistent mode keeps working on the task and may use more tokens. Changes apply from the next turn.';

  @override
  String get composerFastHint =>
      'Faster responses with higher account usage. Changes apply from the next turn.';

  @override
  String get composerFastUnavailable =>
      'Fast support is not confirmed by the catalog. Refresh models in ChatGPT Login settings.';

  @override
  String get composerStandardSpeed => 'Standard';

  @override
  String get composerUltrafastUnavailable =>
      'Ultrafast is unavailable for this account and model. Choose another speed.';

  @override
  String get activityNamedShowMediaToUser => 'Show media to user';

  @override
  String get mediaPlay => 'Play';

  @override
  String get mediaPause => 'Pause';

  @override
  String get mediaPlaybackFailed =>
      'Unable to play this media. The file may be damaged or its codec unsupported on this device.';

  @override
  String get readAloudTitle => 'Read aloud';

  @override
  String get readAloudEngine => 'Reading engine (this device)';

  @override
  String get readAloudOnline => 'Online TTS';

  @override
  String get readAloudOnlineHint =>
      'Uses the connected computer’s TTS settings. The computer must be online.';

  @override
  String get readAloudSystem => 'System TTS';

  @override
  String get readAloudSystemHint => 'Uses this device’s system voices.';

  @override
  String get readAloudDesktopConfig => 'Computer reading configuration';

  @override
  String get readAloudVoice => 'Voice';

  @override
  String get readAloudConfigHint =>
      'Edit the voice, style and provider in Speech Generation settings on your computer.';

  @override
  String get appTitle => 'Mori';

  @override
  String get navSessions => 'Sessions';

  @override
  String get navSettings => 'Settings';

  @override
  String get connectionReconnecting => 'Connecting to Center Server...';

  @override
  String get connectionConnected => 'Connected';

  @override
  String get connectionLostReconnecting => 'Connection lost. Connecting...';

  @override
  String get connectionLiveChannelDisconnected =>
      'Live connection disconnected';

  @override
  String get connectionStillUnreachable =>
      'Still unable to reach Center Server. Check your network and try again.';

  @override
  String get connectionReconnectBanner => 'Connecting…';

  @override
  String get connectionLostBanner => 'Connection lost';

  @override
  String get settingsModelConfig => 'Model configuration';

  @override
  String get settingsSearch => 'Search settings';

  @override
  String get settingsNoResults => 'No matching settings';

  @override
  String get settingsComputer => 'Computer & connection';

  @override
  String get settingsLook => 'Appearance & language';

  @override
  String get settingsLookHint => 'Theme, language, thumbnail quality';

  @override
  String get settingsChat => 'Chat & read aloud';

  @override
  String get settingsChatHint => 'Thinking, input predictions, read aloud';

  @override
  String get settingsNotifications => 'Notifications & Live Activities';

  @override
  String get settingsNotificationsHint => 'Task progress, reply previews';

  @override
  String get settingsRuntime => 'Models & runtime';

  @override
  String get settingsRuntimeHint => 'Models, approvals, context and output';

  @override
  String get settingsTitle => 'Settings';

  @override
  String get settingsNotSignedIn => 'Not signed in';

  @override
  String get settingsConnectPcFirst => 'Connect a PC first';

  @override
  String get settingsAppearance => 'Appearance';

  @override
  String get settingsTheme => 'Theme';

  @override
  String get settingsLanguage => 'Language';

  @override
  String get settingsLanguageSystem => 'System';

  @override
  String get settingsLanguageChinese => 'Chinese';

  @override
  String get settingsLanguageEnglish => 'English';

  @override
  String get settingsShowBilling => 'Show billing';

  @override
  String get settingsShowBillingSubtitle =>
      'Show cumulative usage and cost in Composer.';

  @override
  String get settingsComposerPredictions => 'Show composer predictions';

  @override
  String get settingsComposerPredictionsSubtitle =>
      'Suggest the next message after replies on Codex Login threads. Tap to fill the draft without sending.';

  @override
  String get composerPredictionAccept => 'Use suggestion';

  @override
  String get composerPredictionDismiss => 'Dismiss suggestion';

  @override
  String get settingsThumbnailQuality => 'Media thumbnail quality';

  @override
  String get settingsThumbnailQualityDataSaver => 'Data saver';

  @override
  String get settingsThumbnailQualityBalanced => 'Balanced';

  @override
  String get settingsThumbnailQualityHigh => 'High';

  @override
  String get settingsThumbnailQualityHint =>
      'Sharper thumbnails in the conversation media gallery use more data. Tap an image to open the original.';

  @override
  String settingsThumbnailQualityMaxEdge(int pixels) {
    return 'Longest side up to $pixels px';
  }

  @override
  String get settingsThumbnailQualitySaveFailed =>
      'Could not save thumbnail quality.';

  @override
  String get settingsThumbnailQualityDesktopUpgrade =>
      'Update the desktop app to load sharper thumbnails.';

  @override
  String get settingsThinkingContent => 'Thinking content';

  @override
  String get settingsThinkingContentEphemeral => 'Ephemeral';

  @override
  String get settingsThinkingContentEphemeralHint =>
      'Shown while generating, then auto-hides.';

  @override
  String get settingsThinkingContentCollapsed => 'Collapsed';

  @override
  String get settingsThinkingContentCollapsedHint =>
      'Collapsed when done; expand anytime.';

  @override
  String get settingsThinkingContentExpanded => 'Expanded';

  @override
  String get settingsThinkingContentExpandedHint =>
      'Expanded when done; collapse anytime.';

  @override
  String get settingsThemeSystem => 'System';

  @override
  String get settingsThemeDark => 'Dark';

  @override
  String get settingsThemeLight => 'Light';

  @override
  String get settingsDefaultMode => 'Default mode';

  @override
  String get settingsDefaultModeCaption => 'Composer mode for new sessions';

  @override
  String get settingsDefaultBashReviewMode => 'Default approval mode';

  @override
  String get settingsDefaultBashReviewModeCaption =>
      'Execution approval mode used by Composer for new sessions';

  @override
  String get settingsContextWindow => 'Context';

  @override
  String get settingsContextWindowCaption =>
      'Global limit for every session; smaller model windows still apply';

  @override
  String settingsContextWindowTokens(int tokens) {
    return '$tokens tokens';
  }

  @override
  String get settingsMaxOutputDynamic => 'Dynamic';

  @override
  String get settingsMaxOutputDynamicCaption =>
      'Each request uses the effective window − current full input tokens − 1, capped by the model output limit. Input counting follows provider settings; local estimates are not exact.';

  @override
  String get settingsMaxOutput => 'Max output';

  @override
  String get settingsMaxOutputCaption =>
      'Hard ceiling: request max_tokens is min(model config, this limit). Unset models use this default, never above context − 1';

  @override
  String settingsMaxOutputTokens(int tokens) {
    return '$tokens tokens';
  }

  @override
  String get settingsSessionDefaults => 'Session defaults';

  @override
  String get settingsAutoConnectDesktop => 'Auto-connect to last PC on launch';

  @override
  String get settingsAutoConnectDesktopSubtitle =>
      'Connect to your last PC and show the session list, or turn off to show the PC list';

  @override
  String get settingsRuntimeConfig => 'Runtime config';

  @override
  String get settingsModels => 'More models';

  @override
  String get settingsModelsCaption =>
      'Default auxiliary, approval, and vision models for new threads';

  @override
  String get settingsAccount => 'Account';

  @override
  String get settingsSwitchPc => 'Switch PC';

  @override
  String get settingsSwitchPcSubtitle =>
      'Select or pair another Desktop device';

  @override
  String get setupUnpairPc => 'Remove PC';

  @override
  String setupUnpairPcTitle(String name) {
    return 'Remove $name from your account?';
  }

  @override
  String get setupUnpairPcMessage =>
      'This disconnects the PC from the cloud so phones can no longer control it. You can also remove lost or unreachable computers here.';

  @override
  String get setupUnpairPcPasswordHint =>
      'Enter the same account password as Desktop';

  @override
  String get setupUnpairPcWrongPassword => 'Incorrect password. Try again.';

  @override
  String get setupUnpairPcPasswordRequired => 'Enter your password.';

  @override
  String setupUnpairPcDone(String name) {
    return 'Removed $name from your account';
  }

  @override
  String get authInvalidCredentials => 'Incorrect email or password.';

  @override
  String get settingsSignOut => 'Sign out';

  @override
  String get settingsSignedOut => 'Signed out';

  @override
  String get settingsRealtimeStatus => 'Realtime';

  @override
  String get settingsRealtimeConnected => 'Connected';

  @override
  String get settingsRealtimeConnecting => 'Connecting…';

  @override
  String get settingsRealtimeDisconnected => 'Disconnected';

  @override
  String get settingsRealtimeError => 'Error';

  @override
  String get sessionModeAgentDescription =>
      'Handle tasks directly and call enabled subagents when needed.';

  @override
  String get sessionModePlanDescription =>
      'Create a plan and wait for approval before executing it.';

  @override
  String get sessionModeAskDescription =>
      'Answer and explore code without changing files or running commands.';

  @override
  String get composerSessionModePrompt => 'How do you want to work?';

  @override
  String get composerSessionModeLocked =>
      'This conversation is running, so the work mode can\'t be changed.';

  @override
  String get relativeTimeJustNow => 'Just now';

  @override
  String relativeTimeMinutes(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count minutes',
      one: '1 minute',
    );
    return '$_temp0';
  }

  @override
  String relativeTimeHours(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count hours',
      one: '1 hour',
    );
    return '$_temp0';
  }

  @override
  String relativeTimeDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count days',
      one: '1 day',
    );
    return '$_temp0';
  }

  @override
  String relativeTimeWeeks(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count weeks',
      one: '1 week',
    );
    return '$_temp0';
  }

  @override
  String relativeTimeMonths(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count months',
      one: '1 month',
    );
    return '$_temp0';
  }

  @override
  String relativeTimeYears(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count years',
      one: '1 year',
    );
    return '$_temp0';
  }

  @override
  String get commonCancel => 'Cancel';

  @override
  String get commonSave => 'Save';

  @override
  String get commonClose => 'Close';

  @override
  String get commonRetry => 'Retry';

  @override
  String get commonSubmit => 'Submit';

  @override
  String get commonProcessing => 'Processing...';

  @override
  String get commonExpand => 'Expand';

  @override
  String get commonCollapse => 'Collapse';

  @override
  String get commonBack => 'Back';

  @override
  String get commonRefresh => 'Refresh status';

  @override
  String get commonDelete => 'Delete';

  @override
  String get commonEnable => 'Enable';

  @override
  String get commonEnabled => 'Enabled';

  @override
  String get commonDisabled => 'Disabled';

  @override
  String get commonNotConfigured => 'Not configured';

  @override
  String get commonUnavailable => 'Unavailable';

  @override
  String get commonLoading => 'Loading...';

  @override
  String get filePreviewUnsupported => 'Preview not supported';

  @override
  String get filePreviewLoadFailed => 'Failed to load file';

  @override
  String get filePreviewResourceFailed => 'Failed to load linked resource';

  @override
  String get filePreviewTooLarge => 'File is too large to preview';

  @override
  String get filePreviewTextTooLarge => 'Text file is too large to preview';

  @override
  String get filePreviewEmpty => 'File is empty';

  @override
  String get filePreviewDecodeFailed => 'The file could not be decoded';

  @override
  String get filePreviewSource => 'Source';

  @override
  String get filePreviewRendered => 'Preview';

  @override
  String get filePreviewNoContext => 'This conversation has no file directory';

  @override
  String get filePreviewDirectoryEmpty => 'Folder is empty';

  @override
  String get commonOnline => 'Online';

  @override
  String get commonOffline => 'Offline';

  @override
  String get commonChecking => 'Checking';

  @override
  String get commonNotSelected => 'Not selected';

  @override
  String get toolbarSearch => 'Search sessions and projects';

  @override
  String get toolbarOpenProject => 'Open project';

  @override
  String get toolbarSwitchPc => 'Switch PC';

  @override
  String get threadsTitle => 'Sessions';

  @override
  String get threadNew => 'New session';

  @override
  String get threadTitleGenerating => 'Generating title…';

  @override
  String get threadMore => 'More';

  @override
  String get threadAttentionTitle => 'Needs attention';

  @override
  String get threadAttentionEmpty => 'No sessions need action';

  @override
  String get threadAttentionPlan => 'Plan approval';

  @override
  String get threadAttentionBash => 'Action approval';

  @override
  String get threadBackToBottom => 'Back to bottom';

  @override
  String get threadWorkspaceCopied => 'Working directory copied';

  @override
  String get threadNoSessions => 'No sessions';

  @override
  String get threadsLoadFailedTitle => 'Couldn\'t load sessions';

  @override
  String get threadSearchHint => 'Search session titles or projects';

  @override
  String get threadSearchClear => 'Clear';

  @override
  String get threadSearchRunning => 'Running';

  @override
  String get threadSearchSessions => 'Sessions';

  @override
  String get threadSearchProjects => 'Projects';

  @override
  String get threadSearchNoResults => 'No matching sessions or projects';

  @override
  String get projectFallbackName => 'Project';

  @override
  String get projectNoProjects => 'No projects yet';

  @override
  String get projectNoProjectsHint =>
      'Open a project from the top right and enter a path on Desktop to begin.';

  @override
  String get projectOpen => 'Open project';

  @override
  String get projectOpening => 'Reading Desktop folders...';

  @override
  String get projectOpenCurrentFolder => 'Open current folder';

  @override
  String get projectNoSubfolders => 'This folder has no subfolders';

  @override
  String get projectParentFolder => 'Parent folder';

  @override
  String get projectOpened => 'Project opened';

  @override
  String get projectPin => 'Pin';

  @override
  String get projectUnpin => 'Unpin';

  @override
  String get projectRemove => 'Remove project';

  @override
  String get projectNoPcSelected => 'No PC selected';

  @override
  String get approvalReject => 'Reject';

  @override
  String get approvalApprove => 'Approve';

  @override
  String get approvalApproveExecution => 'Approve execution';

  @override
  String get approvalPlanTitle => 'Plan approval';

  @override
  String get approvalUserRequest => 'User request';

  @override
  String get approvalAnalysis => 'Analysis';

  @override
  String get approvalPlan => 'Plan';

  @override
  String get approvalToolReadTitle => 'Tool read approval';

  @override
  String get approvalBashTitle => 'Bash execution approval';

  @override
  String get approvalNeedsClarification => 'Clarification needed';

  @override
  String get approvalClarificationPrevious => 'Previous question';

  @override
  String get approvalClarificationNext => 'Next question';

  @override
  String get approvalClarificationRecommended => 'Recommended';

  @override
  String get approvalClarificationCustomLabel => 'Other (write an answer)';

  @override
  String get approvalClarificationCustomDescription => 'Enter your own answer.';

  @override
  String get approvalClarificationCustomHint => 'Type your answer';

  @override
  String get approvalClarificationCompleteSelection => 'Confirm';

  @override
  String get approvalClarificationRequired => ' (Required)';

  @override
  String get approvalClarificationEmptySelection => 'Submit empty list';

  @override
  String get approvalClarificationSupplementalDetails => 'Other';

  @override
  String get approvalSeverityCritical => 'Critical';

  @override
  String get approvalSeverityHigh => 'High';

  @override
  String get approvalSeverityMedium => 'Medium';

  @override
  String get approvalSeverityLow => 'Low';

  @override
  String get approvalSkip => 'Skip';

  @override
  String get approvalYes => 'Yes';

  @override
  String get approvalImplementPlan => 'Implementation plan';

  @override
  String get approvalPlanExpand => 'Expand plan';

  @override
  String get approvalPlanCollapse => 'Collapse plan';

  @override
  String get approvalLastRunFailed => 'Last run failed';

  @override
  String get approvalIgnore => 'Ignore';

  @override
  String get approvalExecutePlan => 'Execute plan ↵';

  @override
  String get approvalSubmitEnter => 'Submit ↵';

  @override
  String get approvalReviewEvidence => 'Review evidence';

  @override
  String get approvalAutoReviewFailedTitle => 'Automatic approval declined';

  @override
  String get approvalAutoReviewFailedHint =>
      'Read the reviewer’s risk explanation before approving.';

  @override
  String get approvalAutoReviewErrorTitle =>
      'Automatic approval request failed';

  @override
  String get approvalAutoReviewErrorHint =>
      'The reviewer did not return a valid result; escalated to a human. Raw error below.';

  @override
  String get composerAddImage => 'Add image';

  @override
  String get composerImage => 'Image';

  @override
  String get composerFile => 'File';

  @override
  String get composerPlusModeSection => 'Modes and session';

  @override
  String get composerPlusActionSection => 'Add and actions';

  @override
  String get composerPlusConfigSection => 'Configuration';

  @override
  String get composerPlusPlanHint => 'Plan the steps before making changes';

  @override
  String get composerPlusAskHint =>
      'Ask questions and analyze without editing files';

  @override
  String get composerPlusImageHint =>
      'Attach designs, screenshots or local images';

  @override
  String get composerPlusFileHint =>
      'Upload a file from this device or a cloud drive';

  @override
  String get composerPlusScheduleHint =>
      'Send later or repeat in this conversation';

  @override
  String get composerPlusFirstMessageHint =>
      'Send the first message at a scheduled time';

  @override
  String get composerPlusConfigHint => 'Main agent, prompt and models';

  @override
  String get composerPlusIntegrationsHint =>
      'Built-in browser, computer use and more';

  @override
  String get composerPlusMcpHint => 'Connect external services and tools';

  @override
  String get composerPlusSkillsHint => 'Choose skills for this conversation';

  @override
  String get composerPlusSubagentsHint =>
      'Choose roles and models for this conversation';

  @override
  String get composerPlusEnabled => 'Enabled';

  @override
  String get composerPlusBack => 'Back to menu';

  @override
  String get composerPrimaryAgent => 'Main agent';

  @override
  String get composerRuntimeConfig => 'Runtime config';

  @override
  String get composerPlusMenu => 'More';

  @override
  String composerExitSessionMode(String mode) {
    return 'Exit $mode';
  }

  @override
  String get composerMcpServers => 'MCP Servers';

  @override
  String get composerSpeechRecognition => 'Speech recognition';

  @override
  String get composerVoiceInput => 'Voice input';

  @override
  String get composerVoiceInputFailed => 'Voice recognition failed';

  @override
  String get composerStopVoiceInput => 'Stop voice input';

  @override
  String get composerNoSpeech => 'No speech recognized';

  @override
  String get composerSendHint => 'Send a message...';

  @override
  String get composerSendScheduled => 'Schedule send';

  @override
  String get composerSendQueue => 'Queue';

  @override
  String get composerSendSteer => 'Guide direction';

  @override
  String get composerFollowUp => 'Follow up';

  @override
  String get composerRequestChanges => 'Request changes';

  @override
  String composerPendingImage(int index) {
    return 'Pending image $index';
  }

  @override
  String composerRemoveImage(int index) {
    return 'Remove image $index';
  }

  @override
  String get voiceListening => 'Listening';

  @override
  String get voiceTapToStop => 'Tap anywhere when you are done';

  @override
  String get voiceStop => 'Stop';

  @override
  String get setupConnectPc => 'Connection';

  @override
  String get setupPrevious => 'Previous';

  @override
  String get setupNext => 'Next';

  @override
  String get setupEnterApp => 'Enter app';

  @override
  String get setupTestConnection => 'Test connection';

  @override
  String get setupRetestConnection => 'Test again';

  @override
  String get setupConnectionError => 'Connection error';

  @override
  String get setupRetryConnection => 'Retry connection';

  @override
  String get setupCompleteServerFirst => 'Configure the server first';

  @override
  String get setupLogin => 'Sign in';

  @override
  String get setupRegister => 'Register';

  @override
  String get setupEmail => 'Email';

  @override
  String get setupPassword => 'Password';

  @override
  String get setupRegisterAndLogin => 'Register and sign in';

  @override
  String get setupPairingCode => 'Pairing code';

  @override
  String get setupPairingCodeHint => '8 characters';

  @override
  String get setupScan => 'Scan';

  @override
  String get setupBind => 'Pair';

  @override
  String get setupCompleteLoginFirst => 'Sign in first';

  @override
  String get setupBindPcFirst => 'Sign in first';

  @override
  String get setupNoBoundDevices => 'No registered PCs';

  @override
  String get setupNoRegisteredPcs =>
      'No PCs have signed in on this account yet. Sign in on Desktop with the same account first.';

  @override
  String get setupScanPcCode => 'Connect your computer';

  @override
  String get setupScanPcCodeHint =>
      'Open Settings → Connect in Mori on your computer, choose a connection method, then scan the code.';

  @override
  String get directUnreachable =>
      'Cannot reach this computer. Check Tailscale on both devices and make sure direct access is enabled.';

  @override
  String get directIdentityChanged =>
      'The computer certificate changed. Verify the computer and pair again.';

  @override
  String get directExpired =>
      'This code has expired. Generate a new one on the computer.';

  @override
  String get directInterrupted =>
      'Direct connection interrupted. Check your network and try again.';

  @override
  String get directIncompatible =>
      'Update Mori on both devices and scan a new code.';

  @override
  String get directEnterLink => 'Paste pairing link';

  @override
  String get directLinkHint =>
      'Copy the link from Connect → Tailscale → Pair phone on your computer. Leave the pairing window open.';

  @override
  String get directInvalidLink => 'Enter a complete Mori pairing link.';

  @override
  String get directEditAddress => 'Edit address';

  @override
  String get directEditHint =>
      'Enter this computer’s new Tailscale IPv4 or full .ts.net name. Changes are saved only after verification.';

  @override
  String get directInvalidAddress => 'Enter a valid address without a port.';

  @override
  String get directConnect => 'Connect';

  @override
  String get directCloudSetup =>
      'Set up a Supabase account and cloud sync manually';

  @override
  String get directPending => 'Pairing unconfirmed. Tap to retry.';

  @override
  String get directChooseRoute => 'Choose a connection';

  @override
  String get directRouteHint =>
      'Remote control will use only the selected connection.';

  @override
  String get directComputers => 'Paired computers';

  @override
  String get directForget => 'Forget computer';

  @override
  String get directForgetHint =>
      'Remove the saved credential from this phone. To revoke access, manage authorized phones in the Tailscale card on your computer.';

  @override
  String get directRevoked => 'Access revoked. Scan a new code to pair again.';

  @override
  String get setupDirectHint =>
      'Connect on the same tailnet without a Mori account';

  @override
  String get setupCloudHint =>
      'Sign in for remote control and cloud settings sync';

  @override
  String get setupScanConnect => 'Scan QR code';

  @override
  String get setupManualConfiguration => 'Manual setup';

  @override
  String get setupSelectPc => 'Select PC';

  @override
  String get setupSelectPcHint =>
      'Select a signed-in Desktop to enter the app. Scanning only connects the server.';

  @override
  String get setupCurrent => 'Current';

  @override
  String get setupBound => 'Connected';

  @override
  String get setupSelectOnlinePcFirst =>
      'Select an online PC before entering the app';

  @override
  String get setupBindNewPc => 'Scan to connect';

  @override
  String get pairingScanTitle => 'Scan connect code';

  @override
  String get pairingScanHint =>
      'Place the QR code from Connect on Desktop inside the frame';

  @override
  String get pairingTorchOn => 'Turn flashlight on';

  @override
  String get pairingTorchOff => 'Turn flashlight off';

  @override
  String get setupWizardServerTitle => 'Configure Supabase';

  @override
  String get setupWizardLoginTitle => 'Register / Sign in';

  @override
  String get setupWizardBindTitle => 'Discover PC';

  @override
  String get setupWizardSelectTitle => 'Select PC';

  @override
  String get setupWizardServerSubtitle =>
      'Enter your Supabase project URL and anon key';

  @override
  String get setupWizardLoginSubtitle =>
      'Sign in and register this phone as a mobile device';

  @override
  String get setupWizardBindSubtitle =>
      'After sign-in, PCs on the same account appear automatically';

  @override
  String get setupWizardSelectSubtitle =>
      'Select the PC you want to control remotely';

  @override
  String get setupWizardServerShort => 'Supabase';

  @override
  String get setupWizardAccountShort => 'Account';

  @override
  String get setupWizardPairShort => 'Discover';

  @override
  String get setupStatusServerReachable => 'Supabase reachable';

  @override
  String get setupStatusServerHelp =>
      'Check the project URL, anon key, and network';

  @override
  String get setupStatusAccountDevice => 'Account and mobile device';

  @override
  String get setupStatusRegisteringDevice => 'Registering this device...';

  @override
  String get setupStatusLiveChannel => 'Live channel (Realtime)';

  @override
  String get setupStatusCenterConnected => 'Connected to Supabase';

  @override
  String get setupSupabaseUrlLabel => 'Supabase URL';

  @override
  String get setupSupabaseUrlHint => 'https://xxxx.supabase.co';

  @override
  String get setupAnonKeyLabel => 'Anon key';

  @override
  String get setupAnonKeyHint => 'Public anon key (not service_role)';

  @override
  String get setupAnonKeyKeep => 'Leave blank to keep the saved anon key';

  @override
  String get setupStatusConnecting => 'Connecting...';

  @override
  String get setupStatusPairPc => 'Discover PC';

  @override
  String setupStatusBoundCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count paired PCs',
      one: '1 paired PC',
    );
    return '$_temp0';
  }

  @override
  String get setupStatusPairHint =>
      'After sign-in, PCs on the same account appear automatically';

  @override
  String get setupStatusSelectControlledPc => 'Select PC to control';

  @override
  String setupStatusCheckingDevice(Object name) {
    return '$name · Checking...';
  }

  @override
  String setupStatusDeviceOnline(Object name) {
    return '$name · Online';
  }

  @override
  String setupStatusDeviceOffline(Object name) {
    return '$name · Offline';
  }

  @override
  String get setupStatusDesktopOfflineHelp =>
      'Desktop is offline. Confirm it is connected to the same Server.';

  @override
  String get setupStatusWebSocketDisconnected =>
      'WebSocket is disconnected. Sign in again or pull to refresh.';

  @override
  String get setupProgressTitle => 'Connection progress';

  @override
  String get setupConnectedReady => 'Connected. Select a PC to continue.';

  @override
  String setupOpenedDevice(Object name) {
    return 'Opened $name';
  }

  @override
  String setupBoundDevice(Object name) {
    return 'Connected $name';
  }

  @override
  String setupSelectedDevice(Object name) {
    return 'Selected $name';
  }

  @override
  String setupSelectedDeviceOffline(Object name) {
    return '$name was selected but is currently offline';
  }

  @override
  String setupDeviceOfflineServerHelp(Object name) {
    return '$name is offline. Confirm Desktop is connected to Server.';
  }

  @override
  String setupBoundDeviceOffline(Object name) {
    return '$name was connected but is currently offline';
  }

  @override
  String get setupScanNeedsLogin =>
      'Server details applied. Sign in with the same account password as Desktop, then select a PC.';

  @override
  String get setupScanServerConfigured =>
      'Server configured. Select a PC to control.';

  @override
  String get setupLegacyQr =>
      'QR is missing server details. Enter the Supabase URL and anon key manually, then sign in.';

  @override
  String get setupServerReachable => 'Server is reachable';

  @override
  String get setupServerUnreachable =>
      'Cannot reach the server. Check the address and network.';

  @override
  String get setupServerRequired => 'Configure the server first';

  @override
  String get setupLoginSuccess => 'Signed in. Select a PC to control.';

  @override
  String get setupReconnectAttempted => 'Tried reconnecting WebSocket';

  @override
  String get setupBoundPcFallback => 'Connected PC';

  @override
  String get composerWorkMode => 'Work mode';

  @override
  String get composerWorkModeSubtitle => 'Choose how this session runs';

  @override
  String get composerMode => 'Mode';

  @override
  String get composerBashApproval => 'Bash approval';

  @override
  String get composerBashApprovalSubtitle =>
      'Control confirmation before commands run';

  @override
  String get bashReviewAlways => 'Request approval';

  @override
  String get bashReviewAlwaysDescription =>
      'Always ask before editing files outside the workspace or accessing the internet';

  @override
  String get bashReviewAuto => 'Approve for me';

  @override
  String get bashReviewAutoDescription =>
      'Relevant workspace file contents may be sent to the approval model. You decide if a risk is flagged or review fails.';

  @override
  String get bashReviewAllowAll => 'Full access';

  @override
  String get bashReviewAllowAllDescription =>
      'Unrestricted access to the internet and any file on your computer';

  @override
  String get bashReviewAllowAllConfirm =>
      'Full access auto-allows internet and local-file actions without asking you each time. Continue?';

  @override
  String get composerSettings => 'Composer settings';

  @override
  String get composerUnsupportedImage =>
      'Only JPEG, PNG, GIF, and WebP images are supported';

  @override
  String get composerImageTooLarge => 'Images must be 20 MB or smaller';

  @override
  String composerFilePickFailed(String error) {
    return 'File selection or upload failed: $error';
  }

  @override
  String get composerOrchestrationSelection => 'Orchestration';

  @override
  String activityToolIncomplete(Object text) {
    return 'Tool incomplete · $text';
  }

  @override
  String activityReadFiles(Object count) {
    return 'Read $count files';
  }

  @override
  String activityWroteFiles(Object count) {
    return 'Wrote $count files';
  }

  @override
  String activityEditedFiles(Object count) {
    return 'Edited $count files';
  }

  @override
  String get activitySearchedCode => 'Searched code';

  @override
  String activitySearchedCodeTimes(Object count) {
    return 'Searched code $count times';
  }

  @override
  String activityRanCommands(Object count) {
    return 'Ran $count commands';
  }

  @override
  String activityCalledSubagents(Object count) {
    return 'Called $count subagents';
  }

  @override
  String activityRanTools(Object count) {
    return 'Ran $count tools';
  }

  @override
  String activityDetailCreateTask(Object suffix) {
    return 'Created task$suffix';
  }

  @override
  String activityDetailUpdateTask(Object suffix) {
    return 'Updated task$suffix';
  }

  @override
  String activityDetailWrite(Object suffix) {
    return 'Wrote$suffix';
  }

  @override
  String activityDetailEdit(Object suffix) {
    return 'Edited$suffix';
  }

  @override
  String activityDetailRead(Object suffix) {
    return 'Read$suffix';
  }

  @override
  String activityDetailSearch(Object suffix) {
    return 'Searched$suffix';
  }

  @override
  String activityDetailWebSearch(Object suffix) {
    return 'Web search$suffix';
  }

  @override
  String activityDetailAgent(Object suffix) {
    return 'Called subagent$suffix';
  }

  @override
  String activityDetailTool(Object suffix) {
    return 'Executed$suffix';
  }

  @override
  String activityWebSearches(Object count) {
    return 'Searched the web $count times';
  }

  @override
  String activitySummaryWeb(Object count) {
    return 'Used the web $count times';
  }

  @override
  String activitySummaryCreatedTasks(Object count) {
    return 'Created $count tasks';
  }

  @override
  String activitySummaryUpdatedTasks(Object count) {
    return 'Updated tasks $count times';
  }

  @override
  String activitySummarySkills(Object count) {
    return 'Read $count skills';
  }

  @override
  String activitySummaryMcpTools(Object count) {
    return 'Called $count MCP tools';
  }

  @override
  String activitySummaryImages(Object count) {
    return 'Processed $count images';
  }

  @override
  String activitySummaryBrowser(Object count) {
    return 'Used the browser $count times';
  }

  @override
  String activitySummaryComputerUse(Object count) {
    return 'Used computer use $count times';
  }

  @override
  String activityRunningRead(Object suffix) {
    return 'Reading$suffix';
  }

  @override
  String activityRunningWrite(Object suffix) {
    return 'Writing$suffix';
  }

  @override
  String activityRunningEdit(Object suffix) {
    return 'Editing$suffix';
  }

  @override
  String activityRunningSearch(Object suffix) {
    return 'Searching$suffix';
  }

  @override
  String activityRunningWebSearch(Object suffix) {
    return 'Searching the web$suffix';
  }

  @override
  String activityRunningWebFetch(Object suffix) {
    return 'Fetching$suffix';
  }

  @override
  String activityRunningCommand(Object suffix) {
    return 'Running$suffix';
  }

  @override
  String activityRunningAgent(Object suffix) {
    return 'Calling subagent$suffix';
  }

  @override
  String activityRunningTool(Object suffix) {
    return 'Executing$suffix';
  }

  @override
  String activityRunningSkill(Object suffix) {
    return 'Reading skill$suffix';
  }

  @override
  String activityRunningMcp(Object suffix) {
    return 'Calling MCP$suffix';
  }

  @override
  String get activityRunningMcpSearch => 'Searching MCP tools';

  @override
  String get activityRunningImageCreate => 'Generating image';

  @override
  String get activityRunningComputerUse => 'Controlling computer';

  @override
  String activityRunningBrowserOpen(Object suffix) {
    return 'Opening$suffix';
  }

  @override
  String activityRunningTaskCreate(Object suffix) {
    return 'Creating task$suffix';
  }

  @override
  String activityRunningTaskUpdate(Object suffix) {
    return 'Updating task$suffix';
  }

  @override
  String activityDoneRead(Object suffix) {
    return 'Read$suffix';
  }

  @override
  String get activityDoneReadFallback => 'Read a file';

  @override
  String activityDoneWrite(Object suffix) {
    return 'Wrote$suffix';
  }

  @override
  String get activityDoneWriteFallback => 'Wrote a file';

  @override
  String activityDoneEdit(Object suffix) {
    return 'Edited$suffix';
  }

  @override
  String get activityDoneEditFallback => 'Edited a file';

  @override
  String activityDoneSearch(Object suffix) {
    return 'Searched$suffix';
  }

  @override
  String get activityDoneSearchFallback => 'Searched code';

  @override
  String activityDoneWebSearch(Object suffix) {
    return 'Searched the web$suffix';
  }

  @override
  String get activityDoneWebSearchFallback => 'Searched the web';

  @override
  String activityDoneWebFetch(Object suffix) {
    return 'Fetched$suffix';
  }

  @override
  String get activityDoneWebFetchFallback => 'Fetched a page';

  @override
  String activityDoneCommand(Object suffix) {
    return 'Ran$suffix';
  }

  @override
  String get activityDoneCommandFallback => 'Ran a command';

  @override
  String activityDoneAgent(Object suffix) {
    return 'Called subagent$suffix';
  }

  @override
  String get activityDoneAgentFallback => 'Called a subagent';

  @override
  String activityDoneTaskCreate(Object suffix) {
    return 'Created task$suffix';
  }

  @override
  String get activityDoneTaskCreateFallback => 'Created a task';

  @override
  String activityDoneTaskUpdate(Object suffix) {
    return 'Updated task$suffix';
  }

  @override
  String get activityDoneTaskUpdateFallback => 'Updated a task';

  @override
  String activityDoneSkill(Object suffix) {
    return 'Read skill$suffix';
  }

  @override
  String get activityDoneSkillFallback => 'Read a skill';

  @override
  String activityDoneMcp(Object suffix) {
    return 'Called MCP$suffix';
  }

  @override
  String get activityDoneMcpFallback => 'Called an MCP tool';

  @override
  String get activityDoneMcpSearch => 'Searched MCP tools';

  @override
  String activityDoneTool(Object suffix) {
    return 'Executed$suffix';
  }

  @override
  String get activityDoneToolFallback => 'Executed a tool';

  @override
  String get activityDoneImageCreate => 'Generated an image';

  @override
  String get activityDoneComputerUse => 'Controlled the computer';

  @override
  String activityDoneBrowserOpen(Object suffix) {
    return 'Opened$suffix';
  }

  @override
  String get activityNamedFinalizePlan => 'Submit plan';

  @override
  String get activityNamedCreateImage => 'Generate image';

  @override
  String get activityNamedComputerUse => 'Computer use';

  @override
  String get activityNamedViewImage => 'View image';

  @override
  String get activityNamedDisplayImage => 'Display image';

  @override
  String get activityNamedPublishHtml => 'Publish HTML page';

  @override
  String get activityNamedAgentBrowserOpen => 'Open page';

  @override
  String get activityNamedAgentBrowserSnapshot => 'Snapshot';

  @override
  String get activityNamedAgentBrowserClick => 'Browser click';

  @override
  String get activityNamedAgentBrowserFill => 'Fill form';

  @override
  String get activityNamedAgentBrowserScreenshot => 'Screenshot';

  @override
  String get activityNamedAgentBrowserGetUrl => 'Read URL';

  @override
  String get activityNamedAgentBrowserTabList => 'List tabs';

  @override
  String get activityNamedAgentBrowserTabNew => 'New tab';

  @override
  String get activityNamedAgentBrowserTabSwitch => 'Switch tab';

  @override
  String get activityNamedBrowser => 'Browser action';

  @override
  String get activityNamedWebSearch => 'Web search';

  @override
  String get activityNamedWebFetch => 'Fetch page';

  @override
  String get activityCreatingTask => 'Creating task';

  @override
  String get activityCreatedTask => 'Created task';

  @override
  String get activityUpdatingTask => 'Updating task';

  @override
  String get activityUpdatedTask => 'Updated task';

  @override
  String get activityWriting => 'Writing';

  @override
  String activityWritingFileTarget(Object target) {
    return 'Writing $target';
  }

  @override
  String get activityWritingFile => 'Preparing to write a file';

  @override
  String activityWritingReadTarget(Object target) {
    return 'Reading $target';
  }

  @override
  String get activityWritingRead => 'Preparing to read a file';

  @override
  String activityWritingCommandTarget(Object target) {
    return 'Running $target';
  }

  @override
  String get activityWritingCommand => 'Preparing to write a command';

  @override
  String activityWritingTool(Object tool) {
    return 'Calling $tool';
  }

  @override
  String get activityWritingUnknown => 'Preparing a tool call';

  @override
  String get activityWrote => 'Wrote';

  @override
  String get activityEditing => 'Editing';

  @override
  String get activityEdited => 'Edited';

  @override
  String get activityEditedFile => 'Edited a file';

  @override
  String get activityReading => 'Reading';

  @override
  String get activityRead => 'Read';

  @override
  String get activitySearching => 'Searching';

  @override
  String get activitySearched => 'Searched';

  @override
  String get activityRunning => 'Running';

  @override
  String get activityRan => 'Ran';

  @override
  String get activityRanCommand => 'Ran a command';

  @override
  String activityViewImages(Object count) {
    return 'View $count images';
  }

  @override
  String get activityImageViewViewing => 'Viewing 1 image';

  @override
  String get activityImageViewViewed => 'Viewed 1 image';

  @override
  String get activityImageDisplayViewing => 'Showing media to you';

  @override
  String get activityImageDisplayViewed => 'Shared media with you';

  @override
  String get activityImageDisplayErrorReadFailed =>
      'Failed to load the displayed media.';

  @override
  String get activityImageDisplayTapToRetry => 'Tap to retry';

  @override
  String activityImageDisplayLoadingPercent(int percent) {
    return '$percent%';
  }

  @override
  String get taskImageDisplayHistory => 'Displayed media';

  @override
  String get taskImageGenerationHistory => 'Drawing tasks';

  @override
  String get taskHtmlHostHistory => 'HTML pages';

  @override
  String get taskImageGenerationEmpty => 'No drawing tasks yet';

  @override
  String get taskHtmlHostEmpty => 'No HTML pages yet';

  @override
  String get taskHtmlHostOpenFailed => 'Could not open the page';

  @override
  String get taskImageGenerationStatusRunning => 'In progress';

  @override
  String get taskImageGenerationStatusCompleted => 'Completed';

  @override
  String get taskImageGenerationStatusFailed => 'Failed';

  @override
  String get taskHtmlHostStatusCompleted => 'Completed';

  @override
  String get taskHtmlHostStatusFailed => 'Failed';

  @override
  String get activityHtmlHostPublishing => 'Publishing HTML page';

  @override
  String get activityHtmlHostPublished => 'Published HTML page';

  @override
  String get activityImageViewLoading => 'Reading local image…';

  @override
  String get activityImageViewLocalPath => 'Local path';

  @override
  String activityImageViewPreviewAlt(String name) {
    return 'Viewed image: $name';
  }

  @override
  String activityImageViewOpen(String name) {
    return 'Enlarge $name';
  }

  @override
  String get activityImageViewErrorInvalidPath =>
      'The image path is not a valid absolute path.';

  @override
  String get activityImageViewErrorNotFound =>
      'The file does not exist, or the path belongs to a remote execution environment that Desktop cannot read directly.';

  @override
  String get activityImageViewErrorSymbolicLink =>
      'Image previews do not follow symbolic links because the target would be ambiguous.';

  @override
  String get activityImageViewErrorNotFile =>
      'The path does not point to a regular file.';

  @override
  String get activityImageViewErrorTooLarge =>
      'The image exceeds the 20 MB Feed preview limit.';

  @override
  String get activityImageViewErrorUnsupportedType =>
      'The file content is not a supported PNG, JPEG, GIF, or WebP image.';

  @override
  String get activityImageViewErrorBridgeUnavailable =>
      'The Desktop image reader is unavailable.';

  @override
  String get activityImageViewErrorReadFailed => 'Failed to read the image.';

  @override
  String get activityCallingSubagent => 'Calling subagent';

  @override
  String get activityCalledSubagent => 'Called subagent';

  @override
  String get activityExecuting => 'Executing';

  @override
  String get activityExecuted => 'Executed';

  @override
  String activityListPair(Object first, Object second) {
    return '$first and $second';
  }

  @override
  String activityListEnd(Object head, Object last) {
    return '$head, and $last';
  }

  @override
  String get activityJoinSeparator => ', ';

  @override
  String get activityProcessing => 'Processing';

  @override
  String get activityProcessed => 'Processed';

  @override
  String get activityStoppedByYou => 'You stopped it';

  @override
  String activityStoppedByYouAfter(String duration) {
    return 'You stopped it after $duration';
  }

  @override
  String get activityStoppedUnexpectedly => 'Run stopped';

  @override
  String activityStoppedUnexpectedlyAfter(String duration) {
    return 'Run stopped after $duration';
  }

  @override
  String get activityExecutionProcess => 'Execution process';

  @override
  String get activityExecutionResult => 'Execution result';

  @override
  String get activityFinalOutput => 'Final output';

  @override
  String get activityExpandFull => 'Show all';

  @override
  String get activityCopyMessage => 'Copy message';

  @override
  String get activitySpeakMessage => 'Read aloud';

  @override
  String get activityStopSpeaking => 'Stop reading';

  @override
  String get ttsUnavailable => 'Text-to-speech is unavailable on this device';

  @override
  String get activityMessageCopied => 'Message copied';

  @override
  String get activityClarificationAnswer => 'Question responses';

  @override
  String activityApprovalRejected(String tool) {
    return '$tool approval rejected';
  }

  @override
  String get activityApprovalFeedback => 'Your feedback';

  @override
  String get activityNoneSelected => '(Not selected)';

  @override
  String get activityContinue => 'Continue';

  @override
  String get activityThinking => 'Thinking';

  @override
  String get activityDeepThinkingDone => 'Thought';

  @override
  String activityRunFailed(Object suffix) {
    return 'Run failed$suffix';
  }

  @override
  String activityRunningSuffix(Object suffix) {
    return 'Running$suffix';
  }

  @override
  String activityRanSuffix(Object suffix) {
    return 'Ran$suffix';
  }

  @override
  String get activityFailed => 'Failed';

  @override
  String activitySubagentTask(Object title) {
    return '$title subagent task';
  }

  @override
  String get activityTaskGoal => 'Task goal';

  @override
  String get activityWaitingMission => 'Waiting for task instructions...';

  @override
  String get activityWaitingEvents => 'Waiting for execution events...';

  @override
  String get activityWorking => 'Working';

  @override
  String get activityCompressingContext => 'Compressing context automatically';

  @override
  String get activityContextCompressed => 'Context compressed automatically';

  @override
  String get activityContextCompressionFailed => 'Context compression failed';

  @override
  String get activityContextCompressionPaused =>
      'Automatic context compression paused';

  @override
  String get activityWebSearch => 'Web search';

  @override
  String get activityWebSearchFetch => 'Fetch page';

  @override
  String get activityWebSearchSearching => 'Searching…';

  @override
  String get activityWebSearchFetching => 'Fetching…';

  @override
  String get activityWebSearchFailed => 'Failed';

  @override
  String get activityWebSearchCompleted => 'Completed';

  @override
  String get activityWebSearchQuery => 'Query';

  @override
  String get activityWebSearchStatus => 'Status';

  @override
  String get activityWebSearchAction => 'Action';

  @override
  String get activityWebSearchPattern => 'Pattern';

  @override
  String get activityWebSearchQueries => 'Queries';

  @override
  String get activityWebSearchDuration => 'Duration';

  @override
  String get activityWebSearchOpenPage => 'Open page';

  @override
  String get activityWebSearchFindInPage => 'Find in page';

  @override
  String get activityPromptCacheDrop =>
      'Prompt cache hit rate dropped significantly';

  @override
  String get activityPreparingRetry => 'Preparing to retry';

  @override
  String get activityRunDiagnostics => 'Run diagnostics';

  @override
  String activityAllowOutsideWorkspace(Object tool) {
    return 'Allow $tool outside the workspace?';
  }

  @override
  String get activityToolPermissionRequired => 'Tool permission required';

  @override
  String get activityReadSkill => 'Read skill';

  @override
  String get activityStartSubagent => 'Start subagent';

  @override
  String get activityConnectionFailed => 'Connection failed';

  @override
  String activityConnectionFailedHttp(Object status) {
    return 'Connection failed · HTTP $status';
  }

  @override
  String activityReconnectAttempt(Object attempt, Object max) {
    return 'Reconnect $attempt/$max';
  }

  @override
  String get roleVision => 'Vision';

  @override
  String get roleExplore => 'Explore';

  @override
  String get roleArchitect => 'Architect';

  @override
  String get roleCoder => 'Coder';

  @override
  String get roleReviewer => 'Reviewer';

  @override
  String get roleTester => 'Tester';

  @override
  String get toolRead => 'Read';

  @override
  String get toolWrite => 'Write';

  @override
  String get toolEdit => 'Edit';

  @override
  String get toolSearch => 'Search';

  @override
  String get toolFind => 'Find';

  @override
  String get toolRunCommand => 'Run command';

  @override
  String get toolCall => 'Call';

  @override
  String get toolUpdateTasks => 'Update tasks';

  @override
  String get toolCreateTask => 'Create task';

  @override
  String get toolListTasks => 'List tasks';

  @override
  String get toolReadTaskOutput => 'Read task output';

  @override
  String get toolClarify => 'Clarify';

  @override
  String get toolWebSearch => 'Search the web';

  @override
  String get toolWebFetch => 'Fetch web page';

  @override
  String get threadTasks => 'Task progress';

  @override
  String get threadAutoRead => 'Auto read-aloud';

  @override
  String get threadPlan => 'Plan';

  @override
  String get threadPlanEmpty => 'No plan is available';

  @override
  String get threadCodeReview => 'Code review';

  @override
  String get threadCommitPush => 'Commit and push';

  @override
  String get threadStartFirstForTasks =>
      'Start the session before viewing task progress';

  @override
  String get threadSelectOrchestrationFirst =>
      'Select an orchestration in Composer settings first';

  @override
  String get threadLoadingCommit => 'Loading commit information...';

  @override
  String get threadCommittedPushed => 'Committed and pushed to remote';

  @override
  String get threadPushed => 'Pushed to remote';

  @override
  String get threadCommitted => 'Committed';

  @override
  String threadPullBehind(Object count) {
    return 'Pull ($count behind)';
  }

  @override
  String get threadFetch => 'Fetch';

  @override
  String get threadPulling => 'Pulling...';

  @override
  String get threadPullConflictDesktop =>
      'Pull conflict. Resolve it on Desktop.';

  @override
  String threadPullConflictFiles(Object files) {
    return 'Pull conflicts: $files';
  }

  @override
  String get threadPullSuccess => 'Pulled successfully';

  @override
  String get threadAlreadySynced => 'The current branch is up to date';

  @override
  String get threadFetching => 'Fetching...';

  @override
  String get threadFetchComplete => 'Fetch complete';

  @override
  String get threadTaskListEmpty => 'No task list';

  @override
  String get threadTaskInProgress => 'In progress';

  @override
  String get threadTaskCompleted => 'Completed';

  @override
  String get threadTaskBlocked => 'Blocked';

  @override
  String get threadTaskStopped => 'Stopped';

  @override
  String get threadTaskPending => 'Pending';

  @override
  String get threadDesktopDisconnected => 'Desktop is not connected';

  @override
  String get threadNpmScriptsEmpty => 'No package.json scripts found';

  @override
  String get threadNpmScriptsSearchHint => 'Search scripts';

  @override
  String get threadNpmScriptsNoMatches => 'No matching scripts';

  @override
  String get threadExtraArgs => 'Extra arguments';

  @override
  String threadExtraArgsValue(Object args) {
    return 'Extra arguments: $args';
  }

  @override
  String get threadCustomizeScript => 'Customize command';

  @override
  String get threadPrefixCommand => 'Leading command';

  @override
  String get threadPrefixCommandHint =>
      'e.g. nvm use 20 && export NODE_ENV=production';

  @override
  String get threadRun => 'Run';

  @override
  String get threadRunStarting => 'Starting';

  @override
  String get threadRunRunning => 'Running';

  @override
  String get threadRunCompleted => 'Completed';

  @override
  String get threadRunFailed => 'Failed';

  @override
  String get threadRunStopped => 'Stopped';

  @override
  String get threadStopping => 'Stopping';

  @override
  String get threadStop => 'Stop';

  @override
  String get threadWaitingCommandOutput =>
      'Waiting for command output from Desktop...';

  @override
  String get threadOutputTruncated =>
      'Output is too long. Only the latest content is shown.';

  @override
  String get threadDelete => 'Delete session';

  @override
  String threadDeleteConfirm(Object title) {
    return 'Delete “$title”? This cannot be undone.';
  }

  @override
  String get threadDeleted => 'Session deleted';

  @override
  String get threadEditGuidanceHint => 'Edit guidance message...';

  @override
  String get feedOpening => 'Loading conversation';

  @override
  String get threadProjectionLoading => 'Loading run projection...';

  @override
  String get threadProjectionUnavailable => 'Run projection is not ready';

  @override
  String get threadNoSubagentDetails => 'No subagent details';

  @override
  String get threadNoToolDetails => 'No tool details';

  @override
  String get threadLoadMoreToolDetails => 'Load more details';

  @override
  String get threadRequestingDetails => 'Requesting details...';

  @override
  String get threadDetailsFailed => 'Details request failed';

  @override
  String get threadNoDetailsResponse => 'No details response received';

  @override
  String get threadZeroDetails => 'Desktop returned 0 detail records';

  @override
  String get threadDetailsUnparseable =>
      'The request was sent, but no parseable detail result was received.';

  @override
  String threadDetailsComplete(Object key, Object kind) {
    return 'Request completed, kind=$kind, key=$key.';
  }

  @override
  String get threadEditingGuidance => 'Editing guidance message';

  @override
  String get billingTitle => 'Billing';

  @override
  String get billingComparison => 'Cost comparison';

  @override
  String get billingUnorchestrated => 'Unorchestrated';

  @override
  String billingPlannerEstimate(Object model) {
    return 'Estimated at $model rates';
  }

  @override
  String get billingMainModelEstimate => 'Estimated at main model rates';

  @override
  String get billingEco => 'Mori coding';

  @override
  String get billingEcoSubtitle => 'Actual cost after Mori orchestration';

  @override
  String get billingSavings => 'Savings';

  @override
  String get billingTokenUsage => 'Token usage';

  @override
  String get billingInput => 'Input';

  @override
  String get billingOutput => 'Output';

  @override
  String get billingCacheHitRate => 'Cache hit rate';

  @override
  String get billingCacheRead => 'Cache read';

  @override
  String get billingCacheWrite => 'Cache write';

  @override
  String get billingByModel => 'By model';

  @override
  String get billingContext => 'Context';

  @override
  String get billingComposition => 'Composition';

  @override
  String get billingVsUnorchestrated => 'vs. unorchestrated estimate';

  @override
  String get billingNoComposition => 'No composition details';

  @override
  String get usageNoSavings => 'No savings yet';

  @override
  String usageSavings(Object cost, Object percent) {
    return 'Saved $cost$percent';
  }

  @override
  String get usageFull => '100% full';

  @override
  String usageNearLimit(Object percent) {
    return '$percent% near limit';
  }

  @override
  String usageAlmostFull(Object percent) {
    return '$percent% almost full';
  }

  @override
  String usageUsed(Object percent) {
    return '$percent% used';
  }

  @override
  String get usageAccumulating => 'Cost is accumulating...';

  @override
  String get usagePlanHint => 'Tokens and cost from planning will appear here.';

  @override
  String get usageNoRecords => 'No accumulated token or cost records.';

  @override
  String get usageCostPlaceholder =>
      'Cost — shown after the first model request';

  @override
  String get usageUpdatesPerResponse =>
      'Usage updates after each model response';

  @override
  String get usagePlanUpdates => 'Planning usage updates with model responses';

  @override
  String get usageNoContext => 'No context data';

  @override
  String get usageContextPlaceholder =>
      'Context — shown after the first model request';

  @override
  String get diffNoChanges => 'No uncommitted workspace changes';

  @override
  String get diffTruncated =>
      'The diff is long; some files may not be shown completely';

  @override
  String diffFilesChanged(Object count) {
    return '$count files changed';
  }

  @override
  String get diffNoContent => 'No diff content';

  @override
  String get diffChange => 'Change';

  @override
  String diffLine(int start) {
    return 'Line $start';
  }

  @override
  String diffLineRange(int from, int to) {
    return 'Lines $from-$to';
  }

  @override
  String commitPushFailed(Object error) {
    return 'Commit completed, but push failed: $error';
  }

  @override
  String get commitDestination => 'Commit to';

  @override
  String get commitNewBranch => 'New branch';

  @override
  String get commitCreateBranch => 'Create branch';

  @override
  String get commitBranchName => 'Branch name';

  @override
  String get commonCreate => 'Create';

  @override
  String get commitSelectModel => 'Select generation model';

  @override
  String get commitChanges => 'Commit changes';

  @override
  String commitFilesSummary(int count, int additions, int deletions) {
    return '$count files · +$additions -$deletions';
  }

  @override
  String get commitLoadingModels => 'Loading models...';

  @override
  String get commitNoModel => 'No model configured';

  @override
  String get commitMessageHint =>
      'Commit message (leave blank to generate with AI)';

  @override
  String get commitGenerateMessage => 'Generate commit message with AI';

  @override
  String get commitIncludeUnstaged => 'Include unstaged changes';

  @override
  String get commitCommitting => 'Committing...';

  @override
  String get commitPushing => 'Pushing...';

  @override
  String get commitAndPush => 'Commit and push';

  @override
  String commitPushOnlyAhead(Object count) {
    return 'Push only ($count ahead)';
  }

  @override
  String get composerReasoningOff => 'Off';

  @override
  String get composerReasoningLow => 'Low';

  @override
  String get composerReasoningMedium => 'Medium';

  @override
  String get composerReasoningHigh => 'High';

  @override
  String get composerReasoningExtraHigh => 'Extra high';

  @override
  String get composerReasoningMaximum => 'Max';

  @override
  String get composerNoSubagents =>
      'No enabled roles reported for this session';

  @override
  String get composerOrchestrationNotConfigured =>
      'Orchestration not configured';

  @override
  String get composerModel => 'Model';

  @override
  String get composerAcpModelHint => 'Models come from Grok CLI';

  @override
  String get composerAcpModelDefault => 'Grok default';

  @override
  String get composerAntigravityModelDefault => 'Antigravity default';

  @override
  String get composerAntigravityAccountLocked =>
      'Account is locked for this session';

  @override
  String get composerAntigravityAccountDisconnected => 'Not signed in';

  @override
  String get composerAntigravityAccountUnavailable => 'Unavailable account';

  @override
  String get composerRefreshModels => 'Refresh models';

  @override
  String get composerAcpModelDefaultHint =>
      'Same as Grok CLI\'s current configuration';

  @override
  String get composerAcpModelCurrent => 'Current';

  @override
  String get composerAcpModelLoadFailed =>
      'Could not load models from Grok CLI';

  @override
  String get composerAuxiliaryModel => 'Auxiliary model';

  @override
  String get composerAuxiliaryModelHint =>
      'Used for titles and Git commit messages';

  @override
  String get composerAuxiliaryModelManualFallback =>
      'Sending remains available; titles are not generated and reviews use manual mode';

  @override
  String get composerAuxiliaryModelNeedsMainAgent =>
      'Configure the main Agent before selecting an auxiliary model';

  @override
  String get composerVisionModel => 'Vision model';

  @override
  String get composerVisionModelHint =>
      'Used by the image_view tool; falls back to the main model when unset';

  @override
  String get composerVisionModelFollowMain =>
      'Uses the current main model for vision when unset';

  @override
  String get composerVisionModelNeedsMainAgent =>
      'Configure the main Agent before selecting a vision model';

  @override
  String get composerAuxiliaryModelHintAcp =>
      'Used for title generation and automatic command approval';

  @override
  String get composerVisionModelHintAcp =>
      'Used by the image_view tool; falls back to the Grok model when unset';

  @override
  String get composerCoreKind => 'Harness';

  @override
  String get auxiliaryModelRequiredForAutoReview =>
      'Configure an approval model before enabling automatic reviews';

  @override
  String get auxiliaryModelAutoReviewFallback =>
      'No approval model is configured. Switched to manual review and continued sending';

  @override
  String get composerReasoning => 'Reasoning';

  @override
  String get composerReasoningIntensity => 'Reasoning';

  @override
  String get composerAdvanced => 'Advanced';

  @override
  String get composerAux => 'Aux';

  @override
  String get composerVision => 'Vision';

  @override
  String get composerNone => 'None';

  @override
  String get composerOrchestration => 'Orchestration';

  @override
  String get composerSubagents => 'SubAgents';

  @override
  String get composerOrchestrationComponents => 'Orchestration components';

  @override
  String get composerSessionOnly => 'Settings apply only to this session';

  @override
  String get composerRuntimeCore => 'Harness';

  @override
  String get composerRuntimeCoreLocked =>
      'The Harness is locked for this session';

  @override
  String get composerMainAgent => 'Profile';

  @override
  String get composerMainAgentPrompt => 'Prompt';

  @override
  String get composerBuiltinMainAgentPrompt => 'Follow built-in agent prompt';

  @override
  String get composerMcpDisabledHint =>
      'When disabled, this session will not call tools from this server';

  @override
  String get composerNoSwitchableAgent =>
      'No switchable Agent is available for this session';

  @override
  String get composerNoSwitchableModel =>
      'The current orchestration has no switchable models';

  @override
  String get composerNoReasoningOptions =>
      'The current orchestration has no reasoning options';

  @override
  String get composerNoOrchestrationResources =>
      'No orchestration resources available';

  @override
  String get composerNoMcpServers => 'No MCP servers configured';

  @override
  String get composerNoSkills => 'No Skills available for this project';

  @override
  String get composerSkillsHint => 'Enable available project Skills as needed';

  @override
  String composerProjectSkill(Object layout) {
    return 'Project · $layout';
  }

  @override
  String composerUserSkill(Object layout) {
    return 'User · $layout';
  }

  @override
  String get composerNotEnabled => 'Not enabled';

  @override
  String get composerModelCandidatesHint =>
      'Only models from the selected main-agent provider are shown';

  @override
  String get composerModelLocked =>
      'Models cannot be switched for this session';

  @override
  String get composerModelLoadFailed => 'Failed to load candidate models';

  @override
  String get composerReasoningUnsupported =>
      'The current model does not support reasoning';

  @override
  String get composerSessionReasoningOnly => 'Affects only this session';

  @override
  String get composerSelectOrchestration => 'Select orchestration';

  @override
  String get composerSelectOrchestrationSelection => 'Select orchestration';

  @override
  String composerOrchestrationSummary(Object summary) {
    return 'Orchestration $summary';
  }

  @override
  String get composerSessionSubagentsReadOnly =>
      'Last reported roles (read-only).';

  @override
  String get composerSubagentDraftChooseProject =>
      'Choose a project to configure SubAgents for this draft.';

  @override
  String get composerSubagentDraftOnly =>
      'Only this draft. Project defaults stay unchanged.';

  @override
  String get composerSubagentDraftSaved =>
      'Saved to this draft. Applies to its first message.';

  @override
  String get composerSubagentDraftRestore => 'Use project defaults';

  @override
  String get composerSubagentDraftReview =>
      'The project, SubAgents, or main model changed. Review and save these selections again.';

  @override
  String get composerSubagentDisconnected =>
      'Connect to the desktop to change Subagents.';

  @override
  String get composerSubagentLoadFailed =>
      'Could not read Subagents from the desktop.';

  @override
  String get composerSubagentUpgradeHost =>
      'Update the desktop app to edit Subagents here.';

  @override
  String get composerSubagentHarnessManaged =>
      'This Harness manages its own roles. They cannot be configured here.';

  @override
  String get composerSubagentWaitForIdle =>
      'Wait for this conversation to finish its current run before editing.';

  @override
  String get composerSubagentCodexReadOnly =>
      'This Codex conversation cannot reload its role list now. Wait for it to become idle or start a new conversation.';

  @override
  String get composerSubagentSavedNextTurn =>
      'Saved. Codex will apply the changes on the next turn that can delegate.';

  @override
  String get composerSubagentPendingCodex =>
      'The saved changes are waiting for a turn that can delegate.';

  @override
  String get composerSubagentApplyFailed =>
      'Codex could not apply the saved configuration.';

  @override
  String get composerSubagentSaved => 'Saved to this conversation.';

  @override
  String get composerSubagentSaveFailed =>
      'The desktop did not save these changes. Check the selection and try again.';

  @override
  String get composerSubagentSaveConflict =>
      'The desktop has a newer configuration. Review it before making more changes.';

  @override
  String get composerSubagentSaveUncertain =>
      'Could not verify the save. Reload from the desktop before editing again.';

  @override
  String get composerSubagentNoAvailableRoles =>
      'No roles are available for this conversation.';

  @override
  String get composerSubagentLoginCatalogLoading =>
      'The current Codex Login account’s model list is not loaded. Refresh or follow the main model.';

  @override
  String composerSubagentLoadOauth(String account) {
    return 'Load models for $account';
  }

  @override
  String get composerSubagentRestore =>
      'Restore the last applied configuration';

  @override
  String get composerSubagentFollowMain => 'Follow main model';

  @override
  String get composerSubagentModel => 'Subagent model';

  @override
  String get composerSubagentModelDefault => 'Model default';

  @override
  String get composerSubagentDisableShell => 'Disable shell for this role';

  @override
  String get composerSubagentCodexBuiltin => 'Built into Codex';

  @override
  String get composerSubagentRemovedRole => 'Removed role';

  @override
  String get composerSubagentMinimal => 'Minimal';

  @override
  String get composerSubagentClaudeContext =>
      'Claude requires at least 100k tokens of context on both models and in the global limit.';

  @override
  String get composerSubagentLoginAccount =>
      'Use a model from this conversation’s Codex Login account.';

  @override
  String get composerSubagentEffortUnavailable =>
      'Choose a reasoning level confirmed for this model.';

  @override
  String get composerSubagentRouteUnavailable =>
      'This route is unavailable. Choose another one or turn off this role.';

  @override
  String get composerAgents => 'Agents';

  @override
  String get composerContext => 'Context';

  @override
  String get followUpReorder => 'Drag to reorder messages';

  @override
  String get followUpGuide => 'Guide';

  @override
  String get followUpToTodo => 'Move to todos';

  @override
  String get followUpMovedToTodo =>
      'Moved to todos and removed from the send queue.';

  @override
  String get followUpMerge => 'Merge';

  @override
  String get followUpMergeQueue => 'Queue';

  @override
  String get followUpMergeSplit => 'Split';

  @override
  String get followUpMergeSplitFull => 'Split back to queue';

  @override
  String get followUpMergeRemoveItem => 'Remove from bundle';

  @override
  String followUpMergeSelected(int selected, int total) {
    return '$selected/$total selected';
  }

  @override
  String get followUpMergeNotePlaceholder =>
      'Optional note before merged items';

  @override
  String followUpMergeBadge(int count) {
    return 'Merged $count';
  }

  @override
  String followUpMergeBubbleTitle(int count) {
    return 'Merged · $count items';
  }

  @override
  String get followUpEdit => 'Edit';

  @override
  String get followUpEditing => 'Editing';

  @override
  String get followUpQueuePaused => 'Queue paused';

  @override
  String get followUpQueuePausedEditing =>
      'Queue paused until you finish editing';

  @override
  String followUpQueueActive(Object count) {
    return '$count messages are queued';
  }

  @override
  String get followUpQueuePause => 'Pause';

  @override
  String get followUpQueueResume => 'Resume';

  @override
  String get followUpDeleting => 'Deleting...';

  @override
  String get followUpQueuedGuidance => 'Queued guidance messages';

  @override
  String followUpImages(Object count) {
    return '$count images';
  }

  @override
  String get followUpEmptyGuidance => 'Empty guidance message';

  @override
  String subagentElapsed(Object duration) {
    return 'Elapsed $duration';
  }

  @override
  String get bashApprovalRememberPrefix =>
      'Yes, and don\'t ask again for commands beginning with ';

  @override
  String get mcpApprovalRememberTool =>
      'Allow this tool without asking again (all conversations on this computer) ';

  @override
  String get bashApprovalDenyAdjust => 'No, tell Mori how to adjust';

  @override
  String projectMoreThreads(Object count) {
    return '$count more';
  }

  @override
  String get projectAwaitingApproval => 'Awaiting approval';

  @override
  String get activityThinkingLabel => 'Thinking';

  @override
  String get activitySubagentFallback => 'Subagent';

  @override
  String get threadNpmScripts => 'npm scripts';

  @override
  String get composerAgent => 'Harness';

  @override
  String get composerMcp => 'MCP';

  @override
  String get composerIntegrations => 'Integrations';

  @override
  String get composerIntegrationsHint =>
      'Configure integrations globally on Desktop, then enable them for this session';

  @override
  String get composerIntegrationsLoadFailed =>
      'Failed to load integrations from Desktop';

  @override
  String get composerNoIntegrations =>
      'No integrations are available from Desktop';

  @override
  String get composerBrowser => 'Browser';

  @override
  String get composerVideoGeneration => 'Video Generation';

  @override
  String get composerImageGeneration => 'Creative Drawing';

  @override
  String get composerComputerUse => 'Computer Use';

  @override
  String get composerSkills => 'Skills';

  @override
  String get composerPlanMode => 'Plan Mode';

  @override
  String get composerBashReview => 'Bash Review';

  @override
  String get errorInvalidServerScheme => 'Supabase URL must use HTTP or HTTPS.';

  @override
  String get errorDeviceCredentialsRequired =>
      'Device credentials are required.';

  @override
  String get errorQuickPairQrOutdated =>
      'The QR code is missing project or authorization information. Generate a new code from the latest Desktop app.';

  @override
  String get errorServerUnreachable =>
      'Cannot reach the server. Check the address and network.';

  @override
  String get errorWebSocketDisconnected => 'Realtime channel is not connected.';

  @override
  String get errorRpcTimeout => 'The Desktop request timed out.';

  @override
  String get errorServerUrlRequired => 'Supabase project URL is required.';

  @override
  String get errorAnonKeyRequired => 'Supabase anon key is required.';

  @override
  String get errorBindingRequired =>
      'Pair with a Desktop first to open the Realtime channel.';

  @override
  String get errorConnectionAborted => 'Connection was cancelled.';

  @override
  String get errorWebSocketTimeout => 'Realtime connection timed out.';

  @override
  String get errorRpcFailed => 'The Desktop request failed.';

  @override
  String get errorDeviceCredentialsMissing => 'Device credentials are missing.';

  @override
  String get errorServerOutdated =>
      'Cannot finish QR pairing: pairing-join is not deployed, or the code expired. Deploy Edge Functions, then generate a new QR from Desktop.';

  @override
  String errorHttpRequestFailed(Object status) {
    return 'Request failed with HTTP $status.';
  }

  @override
  String get errorNetworkRequestFailed => 'Network request failed.';

  @override
  String get errorInvalidPairQr => 'Invalid pairing QR code.';

  @override
  String get authNetwork =>
      'Cannot connect to the server. Check your network and try again.';

  @override
  String get authDeviceInactive =>
      'This device was removed or disabled on the server. Configure the connection again.';

  @override
  String get authAccountUnusable =>
      'This account is disabled. Contact an administrator.';

  @override
  String get authRelogin => 'Your session expired. Sign in again.';

  @override
  String get authUnknown => 'Connection failed. Try again later.';

  @override
  String signOutCleanupFailed(Object message) {
    return 'Signed out locally, but server cleanup did not complete: $message';
  }

  @override
  String get speechPermissionDenied =>
      'Microphone permission is required for cloud speech recognition';

  @override
  String get speechUnavailable =>
      'Cloud speech recognition is unavailable on this device';

  @override
  String get speechBusy =>
      'The previous cloud speech recognition request is still running';

  @override
  String get speechNetworkUnavailable =>
      'The cloud speech recognition service is temporarily unavailable';

  @override
  String get speechRecognitionFailed => 'Cloud speech recognition failed';

  @override
  String get asrDesktopOffline => 'The connected Desktop is offline';

  @override
  String get asrNotConfigured =>
      'Configure a cloud speech recognition API key on Desktop first';

  @override
  String get asrCancelled => 'Speech recognition was cancelled';

  @override
  String get asrTimeout => 'The cloud speech recognition request timed out';

  @override
  String get asrAudioTooLarge => 'The recording is larger than the 10 MB limit';

  @override
  String get asrMissingConfig =>
      'Cloud speech recognition configuration is missing';

  @override
  String get asrAuthFailed => 'Cloud speech recognition authentication failed';

  @override
  String get asrRateLimited =>
      'Cloud speech recognition is receiving too many requests';

  @override
  String get asrInvalidResponse =>
      'Cloud speech recognition returned an invalid response';

  @override
  String get asrNetwork => 'The cloud speech recognition request failed';

  @override
  String get landingOpenProject => 'Open a project to start coding';

  @override
  String get landingHomePrompt => 'What are you working on?';

  @override
  String landingProjectPrompt(Object name) {
    return 'What should we build in $name?';
  }

  @override
  String get composerLandingPlaceholder => 'Ask anything';

  @override
  String get composerDraftRecoveryPending =>
      'The previous request did not start. Its content is waiting to be restored.';

  @override
  String get composerDraftRecoveryLoadFailed =>
      'Could not check for content from a request that failed to start.';

  @override
  String get threadFollowUpRefreshFailed =>
      'Could not refresh queued follow-ups.';

  @override
  String get composerRestoreDraft => 'Restore';

  @override
  String get threadProjectionNoPcSelected =>
      'Select a PC before requesting projection details';

  @override
  String get threadEarlierHistoryLoadFailed =>
      'Failed to load earlier conversation history. Pull down at the top to retry.';

  @override
  String get modelCascadeSearchHint => 'Search provider or model…';

  @override
  String get composerMainModelPickerTitle => 'Select main model';

  @override
  String get composerMainModelPickerProvider => 'Provider';

  @override
  String get composerMainModelPickerSelectAccount => 'Select an account first';

  @override
  String get composerMainModelPickerNoAccounts => 'No available accounts';

  @override
  String get composerMainModel => 'Main model';

  @override
  String get composerSelectModel => 'Select model';

  @override
  String get composerThinkingEffort => 'Reasoning';

  @override
  String get composerSelectThinkingEffort => 'Select reasoning level';

  @override
  String get modelCascadeNoMatch => 'No matching models';

  @override
  String get modelCascadeEmpty => 'No models available';

  @override
  String get modelCascadeVendorOther => 'Other';

  @override
  String get markdownMermaidRenderError => 'Failed to render Mermaid diagram';

  @override
  String get markdownMermaidExpand => 'Expand diagram';

  @override
  String get markdownMermaidClosePreview => 'Hide preview';

  @override
  String get markdownMermaidOpenPreview => 'Show preview';

  @override
  String get markdownHtmlCardTitle => 'HTML page';

  @override
  String markdownHtmlLineCount(int count) {
    return '$count lines';
  }

  @override
  String get markdownHtmlOpenPreview => 'Open HTML preview';

  @override
  String get markdownHtmlPreviewTitle => 'HTML preview';

  @override
  String get markdownTableExpand => 'Expand table';

  @override
  String get markdownTableLabel => 'table';

  @override
  String get markdownTableRotateLandscape => 'Landscape view';

  @override
  String get markdownTableRotatePortrait => 'Portrait view';

  @override
  String get composerApprovalModel => 'Approval model';

  @override
  String get composerApprovalModelHint =>
      'Select a chat model for automatic reviews. It can inspect workspace files on demand.';

  @override
  String get composerApprovalModelManualFallback =>
      'Configure an approval model to enable automatic reviews';

  @override
  String get composerApprovalModelNeedsMainAgent =>
      'Configure the main Agent before selecting an approval model';

  @override
  String get composerApprovalModelHintAcp =>
      'Select a chat model for automatic reviews. It can inspect workspace files on demand.';

  @override
  String get schedulingContent => 'Content';

  @override
  String get schedulingTiming => 'When to run';

  @override
  String get schedulingAdvanced => 'Advanced';

  @override
  String get schedulingImageLimit => 'You can add up to 20 images.';

  @override
  String get schedulingTitle => 'Scheduled tasks';

  @override
  String get schedulingMessages => 'Scheduled messages';

  @override
  String get schedulingNewTask => 'New scheduled task';

  @override
  String get schedulingNewMessage => 'Add scheduled message';

  @override
  String get schedulingEdit => 'Edit schedule';

  @override
  String get schedulingEmpty => 'No schedules yet';

  @override
  String get schedulingHint =>
      'Runs on the connected computer. Keep Mori running and the computer awake.';

  @override
  String get schedulingTaskHint =>
      'Each run starts a new conversation. Include all context and expected results.';

  @override
  String get schedulingMessageHint =>
      'Sends to this conversation at the scheduled time, waiting for the current turn if busy.';

  @override
  String get schedulingName => 'Name';

  @override
  String get schedulingOptionalName => 'Name (optional, uses the first line)';

  @override
  String get schedulingPrompt => 'Instructions / message';

  @override
  String get schedulingWorkspace => 'Project directory';

  @override
  String get schedulingOtherProject => 'Other directory';

  @override
  String get schedulingRuntime => 'Runtime configuration and model';

  @override
  String get schedulingTrigger => 'Repeat';

  @override
  String get schedulingOnce => 'Once';

  @override
  String get schedulingInterval => 'Fixed interval';

  @override
  String get schedulingCron => 'Cron';

  @override
  String get schedulingDelay => 'After a delay';

  @override
  String get schedulingAt => 'At a specific time';

  @override
  String get schedulingDelayMinutes => 'Delay (minutes)';

  @override
  String get schedulingIntervalMinutes => 'Repeat interval (minutes)';

  @override
  String get schedulingLocalTime => 'First run (phone local timezone)';

  @override
  String get schedulingCronExpression => 'Cron (minute hour day month weekday)';

  @override
  String get schedulingTimezone => 'IANA timezone, e.g. Asia/Shanghai';

  @override
  String get schedulingCatchUp => 'Catch-up window (minutes, 0–1440)';

  @override
  String get schedulingPreview => 'Preview next 5 runs';

  @override
  String get schedulingEnabled => 'Enabled';

  @override
  String get schedulingPaused => 'Paused / expired';

  @override
  String get schedulingPause => 'Pause';

  @override
  String get schedulingResume => 'Enable';

  @override
  String get schedulingRunNow => 'Run now';

  @override
  String get schedulingSendNow => 'Send now';

  @override
  String get schedulingHistory => 'Run history';

  @override
  String get schedulingNoHistory => 'No runs yet';

  @override
  String get schedulingNext => 'Next run';

  @override
  String get schedulingOpenThread => 'Open conversation';

  @override
  String get schedulingDeleteConfirm =>
      'Delete this schedule? Conversations already started will continue.';

  @override
  String get schedulingRunConfirm =>
      'Run this schedule now? This consumes the scheduled time for a one-time schedule.';

  @override
  String get schedulingExpired =>
      'This one-time schedule has expired. Edit it and choose a future time.';

  @override
  String get schedulingRequired =>
      'Enter the content, valid timing, and a task name and project directory.';

  @override
  String get schedulingConfigRequired =>
      'Choose a complete runtime configuration and an explicit model.';

  @override
  String get schedulingPending => 'Pending';

  @override
  String get schedulingDispatching => 'Starting';

  @override
  String get schedulingRunning => 'Running';

  @override
  String get schedulingWaitingUser => 'Waiting for you';

  @override
  String get schedulingCompleted => 'Completed';

  @override
  String get schedulingFailed => 'Failed';

  @override
  String get schedulingSkipped => 'Skipped';

  @override
  String get schedulingUnknown => 'Unknown';

  @override
  String get schedulingCancelled => 'Cancelled';

  @override
  String get schedulingLoadFailed => 'Unable to load schedules';

  @override
  String get schedulingSaved => 'Schedule saved';

  @override
  String get todosTitle => 'To-dos';

  @override
  String get todosSubtitle => 'A clear space for your next step.';

  @override
  String get todosAdd => 'New to-do';

  @override
  String get todosEdit => 'Edit to-do';

  @override
  String get todosAllProjects => 'All projects';

  @override
  String get todosProject => 'Choose project';

  @override
  String get todosSearchProjects => 'Search project name or path';

  @override
  String get todosSearch => 'Search to-dos or projects';

  @override
  String get todosPending => 'To do';

  @override
  String get todosNotStarted => 'Not started';

  @override
  String get todosInProgress => 'In progress';

  @override
  String get todosCompleted => 'Completed';

  @override
  String get todosMarkComplete => 'Mark complete';

  @override
  String get todosMarkPending => 'Mark incomplete';

  @override
  String get todosEmpty => 'Make room for your next step';

  @override
  String get todosEmptyHint =>
      'Save ideas, questions or screenshots, then bring them into a conversation when you are ready.';

  @override
  String get todosNoResults => 'No matching to-dos';

  @override
  String get todosNoResultsHint =>
      'Try another search or choose a different project.';

  @override
  String get todosNoPending => 'Nothing left to do here';

  @override
  String get todosNoProjects =>
      'No projects available. Open a project from Sessions first.';

  @override
  String get todosInputHint =>
      'What would you like to do? You can add screenshots too…';

  @override
  String get todosImagesHint => 'Up to 5 images, 5 MB each';

  @override
  String get todosAddImage => 'Add image';

  @override
  String get todosRemoveImage => 'Remove image';

  @override
  String get todosPreviewImage => 'View image';

  @override
  String get todosImageInvalid =>
      'Choose a valid PNG, JPEG, GIF or WebP image.';

  @override
  String get todosImageTooLarge => 'Images must be no larger than 5 MB.';

  @override
  String get todosImageLimit => 'You can add up to 5 images.';

  @override
  String get todosSaved => 'To-do saved';

  @override
  String get todosDeleted => 'To-do deleted';

  @override
  String get todosUndo => 'Undo';

  @override
  String get todosMore => 'To-do actions';

  @override
  String get todosCompose => 'Bring into conversation';

  @override
  String get todosNewConversation => 'New conversation';

  @override
  String get todosComposeHint =>
      'Adds an @todo reference for you to review and send. The Agent reads the latest to-do after sending.';

  @override
  String get todosSearchThreads => 'Search conversations in this project';

  @override
  String get todosLoadFailed => 'Unable to load to-dos';

  @override
  String get todosConflict =>
      'This to-do changed on another device. Keep your text, close the editor and reopen it before saving.';

  @override
  String get todosMissing =>
      'This to-do or image was deleted. Refresh the list.';

  @override
  String get todosUpgrade =>
      'Update Mori on the connected computer to use remote to-dos.';

  @override
  String get todosDiscardTitle => 'Discard changes?';

  @override
  String get todosDiscardHint => 'Your unsaved changes will be lost.';

  @override
  String get todosDiscard => 'Discard';

  @override
  String get todosTextLimit => 'To-do text cannot exceed 100,000 characters.';

  @override
  String get codexQuotaTab => 'Usage';

  @override
  String get codexQuotaTitle => 'ChatGPT Login account usage';

  @override
  String codexQuotaCurrentAccount(String name) {
    return 'Session account: $name';
  }

  @override
  String codexQuotaRemaining(String percent) {
    return '$percent% remaining';
  }

  @override
  String codexQuotaDays(String count) {
    return '$count-day quota';
  }

  @override
  String codexQuotaHours(String count) {
    return '$count-hour quota';
  }

  @override
  String codexQuotaResetsAt(String time) {
    return 'Resets on $time';
  }

  @override
  String codexQuotaResetCount(String count) {
    return 'Available resets: $count';
  }

  @override
  String codexQuotaResetExpiresAt(int count, String time) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count resets',
      one: '1 reset',
    );
    return '$_temp0 · Expires $time';
  }

  @override
  String codexQuotaResetNeverExpires(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count resets · Do not expire',
      one: '1 reset · Does not expire',
    );
    return '$_temp0';
  }

  @override
  String codexQuotaResetExpiryUnknown(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count resets',
      one: '1 reset',
    );
    return '$_temp0 · Expiry unknown';
  }

  @override
  String get codexQuotaResetCreditsUnknown => 'Reset credit count unavailable';

  @override
  String get codexQuotaNoCredit => 'This account has no reset credits';

  @override
  String get codexQuotaNothingToReset =>
      'No quota window is available to reset';

  @override
  String get codexQuotaSwitching =>
      'Switching accounts. Reset will be available when complete.';

  @override
  String get codexQuotaSwitchAccount => 'Switch account';

  @override
  String get codexQuotaUseReset => 'Use reset';

  @override
  String get codexQuotaRefresh => 'Refresh usage';

  @override
  String get codexQuotaLoading => 'Loading account usage…';

  @override
  String get codexQuotaIdle => 'No usage data yet';

  @override
  String get codexQuotaNoAccount => 'No signed-in Codex account selected';

  @override
  String get codexQuotaSwitchDescription =>
      'Choose another signed-in account with remaining quota. Usage is checked again before switching.';

  @override
  String get codexQuotaNoCandidates => 'No other signed-in accounts';

  @override
  String get codexQuotaSearch => 'Search accounts';

  @override
  String get codexQuotaNoResults => 'No matching accounts';

  @override
  String get codexQuotaUnavailable =>
      'Account unavailable or out of quota. Refresh and choose another account.';

  @override
  String get codexQuotaUnknown => 'No usage data yet. Refresh to check.';

  @override
  String get codexQuotaExhausted => 'No available quota';

  @override
  String get codexQuotaDisconnected =>
      'Desktop disconnected. Cannot read usage.';

  @override
  String get codexQuotaRemoved =>
      'The active account was removed. Refresh to continue.';

  @override
  String get codexQuotaResetSuccess => 'Usage reset successfully';

  @override
  String codexQuotaUpdatedAt(String time) {
    return 'Updated $time';
  }

  @override
  String get codexQuotaBack => 'Back to usage';

  @override
  String get composerReferencesChoose => 'Add context';

  @override
  String get composerReferencesAll => 'All';

  @override
  String get composerReferencesSsh => 'SSH bookmarks';

  @override
  String get composerReferencesWeb => 'Pages';

  @override
  String get composerReferencesConversation => 'Chats';

  @override
  String get composerReferencesLoading => 'Searching…';

  @override
  String get composerReferencesEmpty =>
      'No matches. Try another name or category.';

  @override
  String get composerReferencesDisconnected =>
      'Connect to your desktop to choose references.';

  @override
  String get composerReferencesMore => 'Keep typing to narrow the results.';

  @override
  String get composerReferencesHint => 'SSH, pages, chats and tools';

  @override
  String get composerReferencesSpeech => 'Speech generation';

  @override
  String get imagePreviewTitle => 'Image preview';

  @override
  String get imageGalleryTitle => 'Media library';

  @override
  String get imageSaveToPhotos => 'Save to Photos';

  @override
  String get imageSaving => 'Saving…';

  @override
  String get imageSavedToPhotos => 'Saved to Photos';

  @override
  String get imageSavePermissionDenied =>
      'Photo access was denied. Allow adding photos in system settings, then try again.';

  @override
  String get imageSaveNotEnoughSpace =>
      'Not enough storage. Free up space and try again.';

  @override
  String get imageSaveUnsupported =>
      'Your photo library does not support this image format.';

  @override
  String get imageSaveUnavailable =>
      'Photo saving is unavailable. Restart the app and try again.';

  @override
  String get imageSaveFailed =>
      'Could not save this image to Photos. Try again.';

  @override
  String get imageCopy => 'Copy';

  @override
  String get imageCopying => 'Copying…';

  @override
  String get imageCopied => 'Copied';

  @override
  String get imageCopyFailed => 'Could not copy this image. Try again.';

  @override
  String get imageCopyUnsupported =>
      'Copying this image format is not supported.';

  @override
  String get imageCopyUnavailable =>
      'Image copying is unavailable. Restart the app and try again.';

  @override
  String get desktopDisplayTitle => 'Desktop display and lock';

  @override
  String get desktopPreventAutoLock => 'Prevent automatic locking';

  @override
  String get desktopDimScreen => 'Set brightness to minimum';

  @override
  String get desktopAutoLockPrevented => 'Automatic locking is prevented';

  @override
  String get desktopAutoLockAllowed => 'Automatic locking is allowed';

  @override
  String get desktopScreenDimmed => 'Confirmed at minimum brightness';

  @override
  String get desktopScreenNotDimmed =>
      'Currently above minimum; enable to dim again';

  @override
  String get desktopDisplayUnknown => 'Current state is unknown';

  @override
  String get desktopDisplayPatrol => 'Patrol';

  @override
  String get desktopDisplayPatrolHint =>
      'Check the desktop every 5 seconds while this page is in the foreground';

  @override
  String get desktopDisplayHint =>
      'Controls the connected desktop. Patrol updates actual state; enable minimum brightness again after another action restores it. Manual locking and lid closing still apply.';

  @override
  String desktopDisplayCheckedAt(String time) {
    return 'Last checked: $time';
  }

  @override
  String get desktopDisplayRestorePending =>
      'Brightness restoration pending; reconnect displays and disable dimming to retry';

  @override
  String get desktopDisplayUnsupported => 'Brightness control is unsupported';

  @override
  String get desktopDisplayUpgrade =>
      'This desktop version does not support display controls. Please update Mori.';

  @override
  String get desktopDisplayDisabled => 'Turned off';

  @override
  String get desktopDisplayTurnOff => 'Turn off display';

  @override
  String get desktopDisplayTurnOn => 'Turn on display';

  @override
  String get desktopDisplayKeepOne => 'At least one display must stay on';

  @override
  String get desktopConnectedDisplays => 'Connected displays';

  @override
  String desktopInternalDisplay(int number) {
    return 'Built-in display $number';
  }

  @override
  String desktopExternalDisplay(int number) {
    return 'External display $number';
  }

  @override
  String get approvalClarificationTitle => 'Answer a question';

  @override
  String get approvalPlanExecutionOptions => 'More plan execution options';

  @override
  String get approvalPlanScheduleExecution => 'Schedule execution';

  @override
  String get approvalPlanExecuteInNewSession => 'Add to new conversation';

  @override
  String get approvalPlanDelegateTitle => 'Execute with a subagent';

  @override
  String get approvalPlanDelegateReadOnly =>
      'Read-only subagent; cannot execute plans';

  @override
  String get approvalPlanDelegateMessage =>
      'Additional instructions for the subagent (optional)';

  @override
  String get approvalPlanDelegateMessageHint =>
      'For example: add tests first, then implement the API…';

  @override
  String get approvalPlanScheduleHint =>
      'Execute this plan in the current conversation at the chosen time. Edit or cancel it in scheduled messages. If the plan or conversation changes, schedule it again.';

  @override
  String get approvalPlanChanged =>
      'The plan changed or was already handled. Open the current plan again.';

  @override
  String get approvalPlanWorkLocationRequired =>
      'Choose an available work location for the source conversation first.';

  @override
  String approvalPlanReferenceLabel(int version) {
    return 'Plan v$version';
  }

  @override
  String get conversationShare => 'Share conversation';

  @override
  String get conversationShareHint =>
      'Publish a snapshot of messages and media copies. Anyone with the link can view it. Check the content before sharing.';

  @override
  String get conversationShareCreate => 'Create share link';

  @override
  String get conversationShareExpires => 'Expires';

  @override
  String get conversationShareCopy => 'Copy link';

  @override
  String get conversationSharePreview => 'Preview share';

  @override
  String get conversationFork => 'Fork conversation';

  @override
  String get conversationForkHint =>
      'Create an independent conversation with this message’s text and images in its draft. The working directory is shared; files are not rolled back.';

  @override
  String get conversationOpen => 'Open conversation';

  @override
  String get conversationMissing =>
      'Conversation was deleted or is unavailable';

  @override
  String get conversationMessageMissing =>
      'The original message was deleted or is no longer in the conversation history';

  @override
  String get conversationMediaDelete => 'Delete media record';

  @override
  String get conversationMediaDeleteHint =>
      'This media will be removed from the conversation artifacts.';

  @override
  String get conversationPlanLinks => 'Plan and execution conversations';

  @override
  String get conversationPlanSource => 'Source plan';

  @override
  String get conversationPlanExecution => 'Execution conversation';

  @override
  String get conversationTodoHistory => 'Transfer history';

  @override
  String get conversationOpenDraft => 'Open draft';

  @override
  String get conversationHistoryError => 'Could not load artifact history';

  @override
  String get conversationWechat => 'WeChat completion notification';

  @override
  String get conversationWechatHint =>
      'Notify your linked WeChat when this conversation completes. Connect WeChat on the desktop and send Mori a message first.';

  @override
  String get usageTitle => 'Usage and costs';

  @override
  String get usageOverview => 'Overview';

  @override
  String get usageAccountHistory => 'Account history';

  @override
  String get usagePeriod5h => '5 hours';

  @override
  String get usagePeriodDay => 'Day';

  @override
  String get usagePeriodWeek => 'Week';

  @override
  String get usagePeriodMonth => 'Month';

  @override
  String get usagePeriodAll => 'All time';

  @override
  String get usageEstimatedCost => 'Est. cost (USD)';

  @override
  String get usageUnpriced => 'Unpriced records';

  @override
  String get usageRecordingFailures => 'Recording failures';

  @override
  String get usageTokenDetails => 'Token details';

  @override
  String get usageTotalTokens => 'Total tokens';

  @override
  String get usageRecords => 'Request records';

  @override
  String get usageInput => 'Input tokens';

  @override
  String get usageOutput => 'Output tokens';

  @override
  String get usageCacheRead => 'Cache reads';

  @override
  String get usageCacheWrite => 'Cache writes';

  @override
  String get usageReasoning => 'Reasoning tokens (included in output)';

  @override
  String get usageTrackingSince => 'Tracking since';

  @override
  String get usageTimeZone => 'Reporting time zone';

  @override
  String get usageEmpty => 'No usage recorded in this time range';

  @override
  String get usageOlder => 'Load older records';

  @override
  String get usagePrevious => 'Previous period';

  @override
  String get usageNext => 'Next period';

  @override
  String get usageAccount => 'Account or provider';

  @override
  String get usageAllProviders => 'All providers';

  @override
  String get usageAllModels => 'All models';

  @override
  String get usageChatgptLogin => 'ChatGPT Login';

  @override
  String get usageChatgptOauth => 'ChatGPT OAuth';

  @override
  String get usageCustomProvider => 'Custom provider';

  @override
  String get usageUnknownAccount => 'No accounts available';

  @override
  String get conversationSearchLoadingError => 'Could not load search data';

  @override
  String get schedulingInterrupted => 'Interrupted';

  @override
  String get conversationDraftMissing =>
      'The original draft was sent, cleared, or deleted';

  @override
  String get multiAgentsTitle => 'Multi-Agents';

  @override
  String get multiAgentsFlowTitle => 'Multi-Agents workflow';

  @override
  String get multiAgentsNeedsAttention => 'Needs attention';

  @override
  String multiAgentsExecutionSessionsCount(int count) {
    return '$count execution sessions';
  }

  @override
  String get multiAgentsStatusPlanning => 'Planning';

  @override
  String get multiAgentsStatusRunning => 'Running';

  @override
  String get multiAgentsStatusAwaitingReview => 'Awaiting review';

  @override
  String get multiAgentsStatusAwaitingPlan => 'Awaiting approval';

  @override
  String get multiAgentsStatusCompleted => 'Accepted';

  @override
  String get multiAgentsStatusPaused => 'Paused';

  @override
  String get multiAgentsStatusStopping => 'Stopping';

  @override
  String get multiAgentsStatusCancelled => 'Stopped';

  @override
  String get multiAgentsStatusInterrupted => 'Interrupted';

  @override
  String get multiAgentsStatusQueued => 'Queued';

  @override
  String get multiAgentsStatusSucceeded => 'Done';

  @override
  String get multiAgentsStatusFailed => 'Failed';

  @override
  String get multiAgentsStatusBlocked => 'Blocked';

  @override
  String get multiAgentsMainCoordinator => 'Main coordinator';

  @override
  String get multiAgentsConvergenceGate => 'Convergence gate';

  @override
  String get multiAgentsAwaitingDispatch => 'Awaiting dispatch';

  @override
  String get multiAgentsNativeSubagentShort => 'Native subagent';

  @override
  String multiAgentsReassignedCount(int count) {
    return 'Reassigned $count';
  }

  @override
  String get multiAgentsHideReassigned => 'Hide reassigned';

  @override
  String get multiAgentsOpenFlowDetails => 'Details';

  @override
  String get multiAgentsTapNodeHint =>
      'Tap a node to inspect or open its session';

  @override
  String get multiAgentsBranchLabel => 'Branch';

  @override
  String get multiAgentsAutoSelectAccount => 'Auto account';

  @override
  String multiAgentsPlanVersion(int version) {
    return 'Plan v$version';
  }

  @override
  String get multiAgentsAgentRequest => 'Agent request';

  @override
  String multiAgentsCompletedProgress(int completed, int total) {
    return 'Completed $completed / $total';
  }

  @override
  String multiAgentsFilterAll(int count) {
    return 'All ($count)';
  }

  @override
  String multiAgentsFilterActive(int count) {
    return 'Active ($count)';
  }

  @override
  String multiAgentsFilterIssues(int count) {
    return 'Issues ($count)';
  }

  @override
  String multiAgentsFilterDone(int count) {
    return 'Done ($count)';
  }

  @override
  String get multiAgentsOpenSession => 'Session';

  @override
  String get multiAgentsCurrentSession => 'Current';

  @override
  String get multiAgentsBackToParent => 'Main session';

  @override
  String multiAgentsMembersBadge(int current, int total) {
    return 'Members $current/$total';
  }

  @override
  String multiAgentsAttemptCount(int attempt) {
    return 'Attempt $attempt';
  }

  @override
  String get multiAgentsIntegrated => 'Integrated';

  @override
  String get multiAgentsManuallyIntegrated => 'Manually integrated';

  @override
  String get multiAgentsDependencies => 'Depends on';

  @override
  String get multiAgentsTaskCriteria => 'Task & acceptance criteria';

  @override
  String get multiAgentsExecutionResult => 'Execution result';

  @override
  String multiAgentsPreviousAttempts(int count) {
    return 'Previous attempts ($count)';
  }

  @override
  String get multiAgentsScopeLabel => 'Scope: ';

  @override
  String get multiAgentsAcceptanceLabel => 'Acceptance: ';

  @override
  String get multiAgentsReviewLabel => 'Review: ';

  @override
  String get multiAgentsIntegrationConflict => 'Integration conflict: ';

  @override
  String get multiAgentsManualIntegration => 'Manual integration: ';

  @override
  String get multiAgentsWaitingForTasks =>
      'Waiting for main agent to split and dispatch tasks…';

  @override
  String multiAgentsNativeProgress(String members) {
    return 'Native subagents: $members';
  }

  @override
  String get multiAgentsPauseDispatch => 'Pause dispatch';

  @override
  String get multiAgentsResumeScheduling => 'Resume';

  @override
  String get multiAgentsStopAll => 'Stop all';

  @override
  String get multiAgentsRetryStop => 'Retry stop';

  @override
  String get multiAgentsStopConfirmTitle => 'Stop Multi-Agents workflow?';

  @override
  String get multiAgentsStopConfirmBody =>
      'This stops all active member sessions and cancels queued tasks.';

  @override
  String get multiAgentsTaskPromptTitle => 'Multi-Agents task';

  @override
  String get multiAgentsTaskPromptShow => 'Show full dispatch instructions';

  @override
  String get multiAgentsTaskPromptHide => 'Hide full dispatch instructions';

  @override
  String get multiAgentsPlanExecuteAction => 'Run with Multi-Agents';

  @override
  String get multiAgentsPlanPickerTitle => 'Choose Multi-Agents team';

  @override
  String get multiAgentsPlanPickerEmpty =>
      'No Multi-Agents configurations yet. Create one on Desktop first.';

  @override
  String multiAgentsSessionSummary(int members, int limit) {
    return 'Independent sessions · $members members · max $limit concurrent';
  }

  @override
  String multiAgentsNativeSummary(int members) {
    return 'Native subagents · $members roles';
  }

  @override
  String get multiAgentsMembersUnavailable =>
      'Some native subagents are unavailable in this session';

  @override
  String get multiAgentsLoadFailed => 'Unable to load Multi-Agents status';

  @override
  String get grokQuotaTitle => 'Grok account usage';

  @override
  String get grokQuotaTotal => 'Monthly total';

  @override
  String get grokQuotaAuto => 'Grok models';

  @override
  String get grokQuotaApi => 'Other models';

  @override
  String get grokQuotaNoAccount => 'No Grok account assigned';

  @override
  String get grokQuotaLogin =>
      'Authorize and enable the Grok account on your desktop to refresh usage.';

  @override
  String get grokQuotaUnavailable => 'Grok usage unavailable';

  @override
  String get grokQuotaTimeout => 'Grok usage request timed out';

  @override
  String get grokQuotaFailed => 'Grok usage request failed';

  @override
  String get antigravityQuotaTitle => 'Antigravity account quota';

  @override
  String get antigravityQuotaWeekly => 'Weekly quota';

  @override
  String get antigravityQuotaModelUnavailable =>
      'No quota bucket for the current model';

  @override
  String get antigravityQuotaOtherModels => 'Other model groups';

  @override
  String get liveActivityNotify =>
      'Notify me when input is needed or the task is interrupted';

  @override
  String get liveActivityNotifyCompletion =>
      'Also notify me when the task completes';

  @override
  String get liveActivityUnavailable => 'The Live Activity is unavailable.';

  @override
  String get liveActivityAutomatic => 'Automatic Live Activities';

  @override
  String get liveActivityAutomaticSubtitle =>
      'Track a task automatically when it starts on a paired desktop. One conversation at a time.';

  @override
  String get liveActivityStop => 'Stop Live Activity';

  @override
  String get liveActivityStart => 'Enable automatic tracking';

  @override
  String get liveActivityShowTitle =>
      'Show the conversation title in the Live Activity';

  @override
  String get liveActivityLocal => 'On-device Live Activities';

  @override
  String get liveActivityLocalSubtitle =>
      'Track tasks while Mori is open and connected. The status may become stale after locking your phone.';

  @override
  String get liveActivityReplyPreview => 'Show Agent reply preview';

  @override
  String get liveActivityReplyPreviewSubtitle =>
      'Show up to two lines of the final reply in the Lock Screen Live Activity.';

  @override
  String get liveActivityAndroidLocal => 'Live task notifications';

  @override
  String get liveActivityAndroidLocalSubtitle =>
      'Track active tasks on your lock screen and shade via a foreground service (status bar chip on Android 16+).';

  @override
  String get liveActivityAndroidPermissionDenied =>
      'Allow Mori notifications first to enable live task updates.';

  @override
  String get liveActivityAndroidPromotion => 'Status bar Live Updates';

  @override
  String get liveActivityAndroidPromotionAction => 'Enable';

  @override
  String get liveActivityAndroidReplyPreviewSubtitle =>
      'Show a preview of the final reply in the completion notification.';

  @override
  String get liveActivityAndroidStop => 'Stop live notification';

  @override
  String get settingsAboutAndUpdates => 'About & Updates';

  @override
  String get settingsCheckForUpdates => 'Check for updates';

  @override
  String get settingsCurrentVersion => 'Current version';

  @override
  String updateBadgeFound(String version) {
    return 'v$version available';
  }

  @override
  String get updateStatusChecking => 'Checking…';

  @override
  String get updateStatusUpToDate => 'Up to date';

  @override
  String updateStatusDownloading(int percent) {
    return 'Downloading $percent%';
  }

  @override
  String get updateStatusPatching => 'Applying patch…';

  @override
  String get updateStatusReady => 'Ready';

  @override
  String get updateSheetTitleAvailable => 'New Mori update available';

  @override
  String get updateSheetTitlePreparing => 'Preparing update';

  @override
  String get updateSheetTitleReady => 'Update ready';

  @override
  String get updateSheetTitlePermission => 'Install permission needed';

  @override
  String updateChipPatch(String size) {
    return 'Delta patch · $size';
  }

  @override
  String updateChipPatchAbi(String abi) {
    return '$abi delta patch';
  }

  @override
  String updateChipFullApk(String abi, String size) {
    return '$abi APK · $size';
  }

  @override
  String get updateNotesTitle => 'What\'s new';

  @override
  String get updateNotesEmpty =>
      'Includes stability and experience improvements.';

  @override
  String get updateActionLater => 'Later';

  @override
  String updateActionUpdateNow(String size) {
    return 'Update now ($size)';
  }

  @override
  String updateActionRetry(String size) {
    return 'Retry ($size)';
  }

  @override
  String get updateActionBackground => 'Background';

  @override
  String get updateActionCancel => 'Cancel';

  @override
  String get updateActionInstallNow => 'Install now';

  @override
  String get updateActionOpenSettings => 'Open settings';

  @override
  String get updateStageDownloadingPatch => 'Downloading delta patch…';

  @override
  String get updateStagePatching => 'Building updated APK…';

  @override
  String get updateStageFallbackFull => 'Patch failed, switching to full APK…';

  @override
  String get updateStageDownloadingFull => 'Downloading full APK…';

  @override
  String get updateStageVerifying => 'Verifying package integrity…';

  @override
  String get updateProgressFooter => 'Auto-verifies and installs when done';

  @override
  String get updateReadyBanner =>
      'Package verified with SHA-256. Tap Install now to continue.';

  @override
  String get updatePermissionBody =>
      'Android requires \"Install unknown apps\" permission for Mori to install updates. Enable it in settings and return here to continue.';

  @override
  String get updateSnackUpToDate => 'Mori is already up to date.';

  @override
  String get updateErrorTimeout =>
      'Update request timed out. Please try again.';

  @override
  String get updateErrorNetwork =>
      'Unable to reach GitHub update feed. Check your network connection.';

  @override
  String get updateErrorInvalidFeed =>
      'Update feed metadata is invalid. Please try again later.';

  @override
  String get updateErrorUnsupportedAbi =>
      'No compatible APK is available for this device architecture.';

  @override
  String get updateErrorDownloadFailed =>
      'Failed to download the update package. Please try again.';

  @override
  String get updateErrorVerificationFailed =>
      'Update integrity check failed. Please try again.';

  @override
  String get updateErrorInstallFailed =>
      'Unable to open the Android installer. Please try again.';

  @override
  String get updateErrorGeneric => 'Update failed. Please try again.';

  @override
  String get quotaPoolTitle => 'Quota pools';

  @override
  String get quotaPoolDescription =>
      'Recommendations from your pool. You decide when to switch.';

  @override
  String get quotaPoolOutsideTitle => 'Outside the pool';

  @override
  String get quotaPoolEmptyMembers =>
      'No accounts in this pool. Add one below.';

  @override
  String quotaPoolMemberCount(String count) {
    return '$count accounts in pool';
  }

  @override
  String get quotaPoolNoAccounts =>
      'No subscription accounts. Add an account on Desktop first.';

  @override
  String get quotaPoolReadFailed =>
      'Could not load the quota pool. Check your Desktop connection and retry.';

  @override
  String get quotaPoolActionFailed =>
      'Could not confirm this change. Check the latest account status before retrying.';

  @override
  String get quotaPoolSelectionChanged =>
      'The account or session changed. Check the recommendation again.';

  @override
  String get quotaPoolCurrent => 'Current account';

  @override
  String get quotaPoolRecommended => 'Recommended';

  @override
  String get quotaPoolIneligible => 'Unavailable';

  @override
  String get quotaPoolCachedUnknown =>
      'Cached quota. Current availability is unconfirmed.';

  @override
  String get quotaPoolQuotaBlocked => 'Quota unavailable or exhausted.';

  @override
  String get quotaPoolAdd => 'Add to pool';

  @override
  String get quotaPoolRemove => 'Remove from pool';

  @override
  String get quotaPoolUseAccount => 'Use account';

  @override
  String get quotaPoolWeekly => 'Weekly';

  @override
  String get quotaPoolFiveHour => '5-hour';

  @override
  String get quotaPoolMonthly => 'Monthly';

  @override
  String get quotaPoolOtherWindow => 'Other quota';

  @override
  String quotaPoolWindowMinutes(String minutes) {
    return '$minutes-minute window';
  }

  @override
  String quotaPoolRemainingCount(String count) {
    return '$count remaining';
  }

  @override
  String get quotaPoolWindowUnknown => 'Unknown';

  @override
  String quotaPoolSuggested(String name) {
    return 'Recommended account: $name';
  }

  @override
  String quotaPoolSuggestedSwitch(String current, String target) {
    return 'Quota pool suggests switching from $current to $target.';
  }

  @override
  String get quotaPoolBlockAssistant =>
      'Account switching is unavailable in the assistant. You can still manage the pool.';

  @override
  String get quotaPoolBlockBusy =>
      'Wait for the current conversation to finish before switching.';

  @override
  String get quotaPoolBlockCodexApi =>
      'This Codex session uses a non-login route. Account switching is unavailable.';

  @override
  String get quotaPoolBlockAntigravity =>
      'This Antigravity conversation cannot switch accounts.';

  @override
  String quotaPoolBlockOtherHarness(String harness) {
    return 'This conversation uses $harness. You can manage this pool without switching.';
  }

  @override
  String get quotaPoolBlockUnavailable =>
      'Account switching is not available in the current context.';
}

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/constants/bash_review_ui.dart';
import '../../core/locale/app_locale_preference.dart';
import '../../core/locale/app_localizations_ext.dart';
import '../../l10n/generated/app_localizations.dart';
import '../../core/models/eco_types.dart';
import '../../core/models/thread_models.dart';
import '../../core/models/account_quota_pool_models.dart';
import '../../core/providers/app_locale_provider.dart';
import '../../core/providers/app_providers.dart';
import '../../core/providers/app_theme_provider.dart';
import '../../core/providers/desktop_auto_connect_provider.dart';
import '../../core/providers/image_display_thumbnail_provider.dart';
import '../../core/theme/app_theme_preference.dart';
import '../../core/update/mobile_update_provider.dart';
import '../../core/theme/eco_icons.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/utils/model_id.dart';
import '../../core/locale/app_error_localizations.dart';
import '../../core/widgets/adaptive_nav_bar.dart';
import '../../core/widgets/eco_grouped_list.dart';
import '../../core/widgets/ios26_native_search_field.dart';
import '../../core/widgets/shell_toolbar_actions.dart';
import '../threads/thread_providers.dart';
import '../threads/account_quota_pool_page.dart';
import '../threads/thread_live_activity.dart';
import '../threads/thread_session_app_bar.dart';
import 'mobile_update_section.dart';
import 'settings_disclosure_row.dart';
import 'settings_labels.dart';
import 'settings_workflow_persistence.dart';
import '../../core/preferences/thinking_display_preferences.dart';
import '../../core/providers/thinking_display_provider.dart';

enum SettingsCategory {
  account,
  computer,
  look,
  chat,
  notifications,
  runtime,
  usage,
  about;

  String title(AppLocalizations l) => switch (this) {
    account => l.settingsAccount,
    computer => l.settingsComputer,
    look => l.settingsLook,
    chat => l.settingsChat,
    notifications => l.settingsNotifications,
    runtime => l.settingsRuntime,
    usage => l.usageTitle,
    about => l.settingsAboutAndUpdates,
  };
}

class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key, this.category});
  final SettingsCategory? category;
  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  final _search = TextEditingController();
  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final category = widget.category;
    final credentials = ref.watch(credentialsProvider);
    final l10n = context.l10n;
    final themePreference = ref.watch(appThemePreferenceProvider);
    final localePreference = ref.watch(appLocalePreferenceProvider);
    final thinkingDisplayMode = ref.watch(thinkingDisplayModeProvider);
    final thumbnailQuality = ref.watch(imageDisplayThumbnailQualityProvider);
    final autoConnectDesktop = ref.watch(
      desktopAutoConnectPreferenceProvider.select((value) => value.enabled),
    );
    final workflowAsync = ref.watch(workflowSettingsProvider);
    final modelSettingsAsync = ref.watch(modelSettingsProvider);
    final workflow = workflowAsync.valueOrNull;
    final modelSettings = modelSettingsAsync.valueOrNull;
    final desktopConnected = ref.watch(desktopRpcProvider) != null;
    final settingsLoadFailed =
        modelSettingsAsync.hasError || workflowAsync.hasError;

    final themeValue = switch (themePreference) {
      AppThemePreference.system => l10n.settingsThemeSystem,
      AppThemePreference.dark => l10n.settingsThemeDark,
      AppThemePreference.light => l10n.settingsThemeLight,
    };
    final languageValue = switch (localePreference) {
      AppLocalePreference.system => l10n.settingsLanguageSystem,
      AppLocalePreference.zhCN => l10n.settingsLanguageChinese,
      AppLocalePreference.enUS => l10n.settingsLanguageEnglish,
    };
    final thinkingValue = switch (thinkingDisplayMode) {
      ThinkingDisplayMode.ephemeral => l10n.settingsThinkingContentEphemeral,
      ThinkingDisplayMode.collapsed => l10n.settingsThinkingContentCollapsed,
      ThinkingDisplayMode.expanded => l10n.settingsThinkingContentExpanded,
    };
    final bashReviewMode = normalizeBashReviewMode(
      workflow?.defaultBashReviewMode,
    );
    final bashReviewValue = bashReviewUi(bashReviewMode, l10n).title;
    final contextLimit =
        workflow?.contextWindowLimitTokens ?? defaultContextWindowLimitTokens;
    final contextValue = contextWindowLimitLabel(contextLimit);
    final maxOutputLimit =
        workflow?.maxOutputLimitTokens ?? defaultMaxOutputLimitTokens;
    final maxOutputValue = maxOutputLimit == dynamicMaxOutputLimitTokens
        ? l10n.settingsMaxOutputDynamic
        : maxOutputLimitLabel(maxOutputLimit as int);

    final selection = workflow?.defaultOrchestrationSelection;
    final mainAgentId = selection?.mainAgentConfigId.trim() ?? '';
    final mainAgentName = modelSettings?.mainAgentConfigs
        .where((config) => config.id == mainAgentId)
        .map((config) => config.name)
        .firstOrNull;
    final mainModelName = selection?.mainModel?.modelId;
    final orchestrationValue = settingsLoadFailed
        ? l10n.settingsRealtimeError
        : mainModelName != null && mainModelName.isNotEmpty
        ? shortenModelId(mainModelName)
        : (mainAgentName == null || mainAgentName.isEmpty)
        ? l10n.commonNotConfigured
        : mainAgentName;

    final frostCanvas = ecoColors(context).bgMain;
    final updatesSupported = ref.watch(
      mobileUpdateProvider.select((state) => state.supported),
    );
    final desktopLabel = ref.watch(selectedDesktopLabelProvider);
    final connection =
        ref.watch(connectionStatusProvider).valueOrNull?.state ??
        EcoConnectionState.disconnected;

    return Scaffold(
      backgroundColor: category == null ? Colors.transparent : null,
      extendBodyBehindAppBar: category == null,
      appBar: category != null
          ? AppBar(title: Text(category.title(l10n)))
          : AppBar(
              backgroundColor: Colors.transparent,
              forceMaterialTransparency: true,
              elevation: 0,
              scrolledUnderElevation: 0,
              surfaceTintColor: Colors.transparent,
              shadowColor: Colors.transparent,
              title: Text(l10n.settingsTitle),
              actions: const [ShellToolbarActions()],
            ),
      // Measure AppBar clearance from body MediaQuery (not parent of Scaffold).
      body: Builder(
        builder: (bodyContext) {
          final listTopPad = sessionAppBarChromeHeight(bodyContext);
          final listBottomPad = adaptiveNavOverlayInset(bodyContext);
          return Stack(
            fit: StackFit.expand,
            children: [
              credentials.when(
                data: (creds) {
                  final signedIn = creds.hasUserSession || creds.isProvisioned;
                  final liveActivityDesktop =
                      ref.watch(selectedDesktopIdProvider) ??
                      creds.selectedDesktopId;
                  final direct =
                      liveActivityDesktop != null &&
                      liveActivityDesktop ==
                          ref.watch(ecoCenterClientProvider).directDesktopId;
                  final online = direct || liveActivityDesktop == null
                      ? null
                      : ref
                            .watch(desktopPresenceProvider)
                            .valueOrNull
                            ?.where(
                              (device) => device.id == liveActivityDesktop,
                            )
                            .firstOrNull
                            ?.online;
                  final status = _realtimeStatusConfig(
                    liveActivityDesktop == null || online == false
                        ? EcoConnectionState.disconnected
                        : connection,
                    l10n,
                    ecoColors(context),
                  );
                  final showLiveActivitySettings =
                      !direct &&
                      signedIn &&
                      liveActivityDesktop != null &&
                      ref.watch(liveActivityAvailableProvider).valueOrNull ==
                          true;
                  final showLocalLiveActivitySettings =
                      !direct &&
                      signedIn &&
                      liveActivityDesktop != null &&
                      ref
                              .watch(localLiveActivityAvailableProvider)
                              .valueOrNull ==
                          true;
                  final isAndroidPlatform =
                      !kIsWeb &&
                      defaultTargetPlatform == TargetPlatform.android;
                  final androidLiveUpdateStatus =
                      showLocalLiveActivitySettings && isAndroidPlatform
                      ? ref.watch(androidLiveUpdateStatusProvider).valueOrNull
                      : null;
                  final showAndroidPromotionSetting =
                      androidLiveUpdateStatus != null &&
                      androidLiveUpdateStatus.promotedSupported &&
                      !androidLiveUpdateStatus.promotedGranted;

                  final account = SettingsDisclosureRow(
                    title:
                        creds.userDisplayName ??
                        creds.userEmail ??
                        l10n.settingsNotSignedIn,
                    subtitle: creds.userDisplayName != null
                        ? creds.userEmail
                        : creds.deviceName,
                    leading: CircleAvatar(
                      backgroundColor: ecoColors(context).accentSoft,
                      child: Text(
                        (creds.userDisplayName ?? creds.userEmail ?? '?')
                            .characters
                            .take(1)
                            .toString()
                            .toUpperCase(),
                      ),
                    ),
                    onTap: category == null
                        ? () => open(SettingsCategory.account)
                        : null,
                  );
                  final rows = <SettingsCategory, List<Widget>>{
                    SettingsCategory.account: [
                      account,
                      if (signedIn)
                        SettingsDisclosureRow(
                          icon: EcoIcons.logout,
                          title: l10n.settingsSignOut,
                          destructive: true,
                          onTap: () async {
                            final client = ref.read(ecoCenterClientProvider);
                            await client.clearSession();
                            ref.invalidate(credentialsProvider);
                            ref.invalidate(bindingsProvider);
                            ref.invalidate(desktopPresenceProvider);
                            ref.read(selectedDesktopIdProvider.notifier).state =
                                null;
                            if (context.mounted) {
                              context.go('/connect');
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(content: Text(l10n.settingsSignedOut)),
                              );
                            }
                          },
                        ),
                    ],
                    SettingsCategory.computer: [
                      if (signedIn)
                        SettingsDisclosureRow(
                          icon: EcoIcons.desktop,
                          title: l10n.settingsSwitchPc,
                          subtitle: l10n.settingsSwitchPcSubtitle,
                          onTap: () => context.push('/connect'),
                        ),
                      SettingsSwitchRow(
                        title: l10n.settingsAutoConnectDesktop,
                        subtitle: l10n.settingsAutoConnectDesktopSubtitle,
                        value: autoConnectDesktop,
                        enabled: true,
                        onChanged: (value) async {
                          try {
                            await ref
                                .read(
                                  desktopAutoConnectPreferenceProvider.notifier,
                                )
                                .setEnabled(value);
                          } catch (error) {
                            if (context.mounted) {
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(
                                  content: Text(localizedAppError(error, l10n)),
                                ),
                              );
                            }
                          }
                        },
                      ),
                      SettingsDisclosureRow(
                        title: l10n.desktopDisplayTitle,
                        onTap: () => context.push('/settings/desktop-display'),
                      ),
                    ],
                    SettingsCategory.look: [
                      SettingsDisclosureRow(
                        title: l10n.settingsTheme,
                        value: themeValue,
                        onTap: () => context.push('/settings/theme'),
                      ),
                      SettingsDisclosureRow(
                        title: l10n.settingsLanguage,
                        value: languageValue,
                        onTap: () => context.push('/settings/language'),
                      ),
                      SettingsDisclosureRow(
                        title: l10n.settingsThumbnailQuality,
                        value: thumbnailQualityLabel(thumbnailQuality, l10n),
                        onTap: () =>
                            context.push('/settings/thumbnail-quality'),
                      ),
                    ],
                    SettingsCategory.chat: [
                      SettingsDisclosureRow(
                        title: l10n.settingsThinkingContent,
                        value: thinkingValue,
                        onTap: () => context.push('/settings/thinking-content'),
                      ),
                      SettingsDisclosureRow(
                        title: l10n.readAloudTitle,
                        onTap: () => context.push('/settings/read-aloud'),
                      ),
                      SettingsSwitchRow(
                        title: l10n.settingsComposerPredictions,
                        subtitle: l10n.settingsComposerPredictionsSubtitle,
                        value: workflow?.composerPredictionsEnabled ?? true,
                        enabled: desktopConnected,
                        onChanged: (value) =>
                            saveSettingsComposerPredictionsEnabled(
                              ref,
                              context: context,
                              nextValue: value,
                            ),
                      ),
                    ],
                    if (showLocalLiveActivitySettings ||
                        showLiveActivitySettings)
                      SettingsCategory.notifications: [
                        if (showLocalLiveActivitySettings) ...[
                          const LocalLiveActivitySetting(),
                          if (isAndroidPlatform) ...[
                            const LocalLiveActivityCompletionNotifySetting(),
                          ],
                          const LocalLiveActivityReplySetting(),
                          if (showAndroidPromotionSetting) ...[
                            const AndroidLiveUpdatePromotionSetting(),
                          ],
                        ],
                        if (showLiveActivitySettings) ...[
                          AutomaticLiveActivitySetting(
                            desktopId: liveActivityDesktop,
                          ),
                        ],
                      ],
                    SettingsCategory.runtime: [
                      SettingsDisclosureRow(
                        title: l10n.settingsModelConfig,
                        value: orchestrationValue,
                        onTap: () => context.push('/settings/models'),
                      ),
                      SettingsDisclosureRow(
                        title: l10n.quotaPoolTitle,
                        onTap: () => showAccountQuotaPool(
                          context: context,
                          request: const AccountQuotaPoolRequest(),
                        ),
                      ),
                      SettingsDisclosureRow(
                        title: l10n.settingsDefaultBashReviewMode,
                        value: bashReviewValue,
                        onTap: () =>
                            context.push('/settings/default-bash-review'),
                      ),
                      SettingsDisclosureRow(
                        title: l10n.settingsContextWindow,
                        value: contextValue,
                        onTap: () => context.push('/settings/context-window'),
                      ),
                      SettingsDisclosureRow(
                        title: l10n.settingsMaxOutput,
                        value: maxOutputValue,
                        onTap: () => context.push('/settings/max-output'),
                      ),
                    ],
                    SettingsCategory.usage: [
                      SettingsDisclosureRow(
                        title: l10n.usageTitle,
                        onTap: () => context.push('/settings/usage'),
                      ),
                      SettingsSwitchRow(
                        title: l10n.settingsShowBilling,
                        subtitle: l10n.settingsShowBillingSubtitle,
                        value: workflow?.showBilling ?? true,
                        enabled: desktopConnected,
                        onChanged: (value) => saveSettingsShowBilling(
                          ref,
                          context: context,
                          nextValue: value,
                        ),
                      ),
                    ],
                    if (updatesSupported)
                      SettingsCategory.about: [
                        const MobileUpdateSettingsSection(),
                      ],
                  };
                  if (category != null) {
                    final items = rows[category];
                    return ListView(
                      padding: EdgeInsets.only(
                        bottom: MediaQuery.paddingOf(context).bottom + 24,
                      ),
                      children: [
                        if (items == null)
                          Center(
                            child: Text(
                              category == SettingsCategory.notifications
                                  ? l10n.liveActivityUnavailable
                                  : l10n.commonUnavailable,
                            ),
                          )
                        else if (category == SettingsCategory.about)
                          ...items
                        else
                          _group(items),
                      ],
                    );
                  }
                  final query = _search.text.trim().toLowerCase();
                  final results = <Widget>[];
                  if (query.isNotEmpty) {
                    for (final entry in rows.entries) {
                      final key = entry.key;
                      final matches = entry.value.where((row) {
                        final terms = <String>[
                          key.title(l10n),
                          if (row is SettingsDisclosureRow) ...[
                            row.title,
                            ?row.subtitle,
                          ],
                          if (row is SettingsSwitchRow) row.title,
                          if (row is SettingsDisclosureRow &&
                              row.title == l10n.settingsModelConfig) ...[
                            l10n.settingsModels,
                            l10n.settingsRuntimeConfig,
                            l10n.composerMainModel,
                            l10n.composerMainAgentPrompt,
                            l10n.composerAuxiliaryModel,
                            l10n.composerApprovalModel,
                            l10n.composerVisionModel,
                          ],
                          if (row is LocalLiveActivitySetting)
                            isAndroidPlatform
                                ? l10n.liveActivityAndroidLocal
                                : l10n.liveActivityLocal,
                          if (row is AutomaticLiveActivitySetting)
                            l10n.liveActivityAutomatic,
                          if (row is LocalLiveActivityReplySetting)
                            l10n.liveActivityReplyPreview,
                          if (row is LocalLiveActivityCompletionNotifySetting)
                            l10n.liveActivityNotifyCompletion,
                          if (row is AndroidLiveUpdatePromotionSetting)
                            l10n.liveActivityAndroidPromotion,
                          if (row is MobileUpdateSettingsSection) ...[
                            l10n.settingsCheckForUpdates,
                            l10n.settingsCurrentVersion,
                          ],
                        ];
                        return terms.any(
                          (t) => t.toLowerCase().contains(query),
                        );
                      }).toList();
                      if (matches.isNotEmpty) {
                        results.add(
                          key == SettingsCategory.about
                              ? matches.first
                              : _group(matches, label: key.title(l10n)),
                        );
                      }
                    }
                  }
                  Widget link(
                    SettingsCategory key,
                    IconData icon,
                    int color, [
                    String? hint,
                  ]) => SettingsDisclosureRow(
                    title: key.title(l10n),
                    subtitle: hint,
                    leading: Container(
                      width: 34,
                      height: 34,
                      decoration: BoxDecoration(
                        color: Color(color),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Icon(icon, color: Colors.white, size: 21),
                    ),
                    onTap: () => open(key),
                  );
                  return ListView(
                    keyboardDismissBehavior:
                        ScrollViewKeyboardDismissBehavior.onDrag,
                    padding: EdgeInsets.only(
                      top: listTopPad + 8,
                      bottom: listBottomPad + 20,
                    ),
                    children: [
                      if (IOS26NativeSearchField.isSupported)
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          child: IOS26NativeSearchField(
                            placeholder: l10n.settingsSearch,
                            onChanged: (text) =>
                                setState(() => _search.text = text),
                          ),
                        )
                      else
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 16),
                          child: TextField(
                            controller: _search,
                            onChanged: (_) => setState(() {}),
                            decoration: InputDecoration(
                              hintText: l10n.settingsSearch,
                              prefixIcon: const Icon(Icons.search),
                              filled: true,
                              fillColor: ecoColors(context).composerPillBg,
                              isDense: true,
                              border: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(12),
                                borderSide: BorderSide.none,
                              ),
                              suffixIcon: _search.text.isEmpty
                                  ? null
                                  : IconButton(
                                      icon: const Icon(Icons.cancel_outlined),
                                      onPressed: () => setState(_search.clear),
                                    ),
                            ),
                          ),
                        ),
                      if (query.isNotEmpty) ...[
                        if (results.isEmpty)
                          Padding(
                            padding: const EdgeInsets.all(32),
                            child: Center(child: Text(l10n.settingsNoResults)),
                          ),
                        ...results,
                      ] else ...[
                        _group([
                          account,
                          SettingsDisclosureRow(
                            title: desktopLabel ?? l10n.settingsComputer,
                            subtitle: desktopLabel == null
                                ? null
                                : l10n.settingsComputer,
                            leading: SizedBox(
                              width: 40,
                              child: Icon(
                                EcoIcons.desktop,
                                color: ecoColors(context).accent,
                              ),
                            ),
                            trailing:
                                !direct &&
                                    online == null &&
                                    connection ==
                                        EcoConnectionState.connected &&
                                    liveActivityDesktop != null
                                ? null
                                : Text(
                                    status.$2,
                                    style: TextStyle(
                                      color: status.$1,
                                      fontSize: 13,
                                    ),
                                  ),
                            onTap: () => open(SettingsCategory.computer),
                          ),
                        ], indent: 66),
                        _group([
                          link(
                            SettingsCategory.look,
                            Icons.contrast,
                            0xff9161e9,
                            l10n.settingsLookHint,
                          ),
                          link(
                            SettingsCategory.chat,
                            Icons.chat_bubble_outline,
                            0xff19ad90,
                            l10n.settingsChatHint,
                          ),
                          if (rows.containsKey(SettingsCategory.notifications))
                            link(
                              SettingsCategory.notifications,
                              Icons.notifications_none,
                              0xffef8e32,
                              l10n.settingsNotificationsHint,
                            ),
                          link(
                            SettingsCategory.runtime,
                            Icons.layers_outlined,
                            0xff5363d7,
                            l10n.settingsRuntimeHint,
                          ),
                        ], indent: 62),
                        _group([
                          link(
                            SettingsCategory.usage,
                            Icons.bar_chart,
                            0xff2fac67,
                          ),
                          if (updatesSupported)
                            link(
                              SettingsCategory.about,
                              EcoIcons.info,
                              0xff8792a6,
                            ),
                        ], indent: 62),
                      ],
                    ],
                  );
                },
                loading: () => const SafeArea(
                  child: Center(
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                ),
                error: (error, _) =>
                    SafeArea(child: Center(child: Text(error.toString()))),
              ),
              if (category == null)
                SessionTopFrostOverlay(canvasColor: frostCanvas),
            ],
          );
        },
      ),
    );
  }

  void open(SettingsCategory key) {
    FocusScope.of(context).unfocus();
    context.push('/settings/group/${key.name}');
  }

  Widget _group(List<Widget> items, {String? label, double indent = 16}) =>
      EcoGroupedSection(
        label: label,
        topSpacing: 16,
        child: Column(
          children: [
            for (final (i, item) in items.indexed) ...[
              if (i > 0) EcoGroupedDivider(indent: indent),
              item,
            ],
          ],
        ),
      );
  (Color, String) _realtimeStatusConfig(
    EcoConnectionState state,
    AppLocalizations l10n,
    EcoColors eco,
  ) {
    return switch (state) {
      EcoConnectionState.connected => (
        eco.online,
        l10n.settingsRealtimeConnected,
      ),
      EcoConnectionState.connecting => (
        eco.warnAccent,
        l10n.settingsRealtimeConnecting,
      ),
      EcoConnectionState.error => (eco.danger, l10n.settingsRealtimeError),
      EcoConnectionState.disconnected => (
        eco.textMuted,
        l10n.settingsRealtimeDisconnected,
      ),
    };
  }
}

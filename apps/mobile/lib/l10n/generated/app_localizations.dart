import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/intl.dart' as intl;

import 'app_localizations_en.dart';
import 'app_localizations_zh.dart';

// ignore_for_file: type=lint

/// Callers can lookup localized strings with an instance of AppLocalizations
/// returned by `AppLocalizations.of(context)`.
///
/// Applications need to include `AppLocalizations.delegate()` in their app's
/// `localizationDelegates` list, and the locales they support in the app's
/// `supportedLocales` list. For example:
///
/// ```dart
/// import 'generated/app_localizations.dart';
///
/// return MaterialApp(
///   localizationsDelegates: AppLocalizations.localizationsDelegates,
///   supportedLocales: AppLocalizations.supportedLocales,
///   home: MyApplicationHome(),
/// );
/// ```
///
/// ## Update pubspec.yaml
///
/// Please make sure to update your pubspec.yaml to include the following
/// packages:
///
/// ```yaml
/// dependencies:
///   # Internationalization support.
///   flutter_localizations:
///     sdk: flutter
///   intl: any # Use the pinned version from flutter_localizations
///
///   # Rest of dependencies
/// ```
///
/// ## iOS Applications
///
/// iOS applications define key application metadata, including supported
/// locales, in an Info.plist file that is built into the application bundle.
/// To configure the locales supported by your app, you’ll need to edit this
/// file.
///
/// First, open your project’s ios/Runner.xcworkspace Xcode workspace file.
/// Then, in the Project Navigator, open the Info.plist file under the Runner
/// project’s Runner folder.
///
/// Next, select the Information Property List item, select Add Item from the
/// Editor menu, then select Localizations from the pop-up menu.
///
/// Select and expand the newly-created Localizations item then, for each
/// locale your application supports, add a new item and select the locale
/// you wish to add from the pop-up menu in the Value field. This list should
/// be consistent with the languages listed in the AppLocalizations.supportedLocales
/// property.
abstract class AppLocalizations {
  AppLocalizations(String locale)
    : localeName = intl.Intl.canonicalizedLocale(locale.toString());

  final String localeName;

  static AppLocalizations of(BuildContext context) {
    return Localizations.of<AppLocalizations>(context, AppLocalizations)!;
  }

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  /// A list of this localizations delegate along with the default localizations
  /// delegates.
  ///
  /// Returns a list of localizations delegates containing this delegate along with
  /// GlobalMaterialLocalizations.delegate, GlobalCupertinoLocalizations.delegate,
  /// and GlobalWidgetsLocalizations.delegate.
  ///
  /// Additional delegates can be added by appending to this list in
  /// MaterialApp. This list does not have to be used at all if a custom list
  /// of delegates is preferred or required.
  static const List<LocalizationsDelegate<dynamic>> localizationsDelegates =
      <LocalizationsDelegate<dynamic>>[
        delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
      ];

  /// A list of this localizations delegate's supported locales.
  static const List<Locale> supportedLocales = <Locale>[
    Locale('en'),
    Locale('zh'),
  ];

  /// No description provided for @composerPersistentMode.
  ///
  /// In en, this message translates to:
  /// **'Persistent mode'**
  String get composerPersistentMode;

  /// No description provided for @composerPersistentHint.
  ///
  /// In en, this message translates to:
  /// **'Persistent mode keeps working on the task and may use more tokens. Changes apply from the next turn.'**
  String get composerPersistentHint;

  /// No description provided for @composerFastHint.
  ///
  /// In en, this message translates to:
  /// **'Faster responses with higher account usage. Changes apply from the next turn.'**
  String get composerFastHint;

  /// No description provided for @composerFastUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Fast support is not confirmed by the catalog. Refresh models in ChatGPT Login settings.'**
  String get composerFastUnavailable;

  /// No description provided for @composerStandardSpeed.
  ///
  /// In en, this message translates to:
  /// **'Standard'**
  String get composerStandardSpeed;

  /// No description provided for @composerUltrafastUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Ultrafast is unavailable for this account and model. Choose another speed.'**
  String get composerUltrafastUnavailable;

  /// No description provided for @activityNamedShowMediaToUser.
  ///
  /// In en, this message translates to:
  /// **'Show media to user'**
  String get activityNamedShowMediaToUser;

  /// No description provided for @mediaPlay.
  ///
  /// In en, this message translates to:
  /// **'Play'**
  String get mediaPlay;

  /// No description provided for @mediaPause.
  ///
  /// In en, this message translates to:
  /// **'Pause'**
  String get mediaPause;

  /// No description provided for @mediaPlaybackFailed.
  ///
  /// In en, this message translates to:
  /// **'Unable to play this media. The file may be damaged or its codec unsupported on this device.'**
  String get mediaPlaybackFailed;

  /// No description provided for @readAloudTitle.
  ///
  /// In en, this message translates to:
  /// **'Read aloud'**
  String get readAloudTitle;

  /// No description provided for @readAloudEngine.
  ///
  /// In en, this message translates to:
  /// **'Reading engine (this device)'**
  String get readAloudEngine;

  /// No description provided for @readAloudOnline.
  ///
  /// In en, this message translates to:
  /// **'Online TTS'**
  String get readAloudOnline;

  /// No description provided for @readAloudOnlineHint.
  ///
  /// In en, this message translates to:
  /// **'Uses the connected computer’s TTS settings. The computer must be online.'**
  String get readAloudOnlineHint;

  /// No description provided for @readAloudSystem.
  ///
  /// In en, this message translates to:
  /// **'System TTS'**
  String get readAloudSystem;

  /// No description provided for @readAloudSystemHint.
  ///
  /// In en, this message translates to:
  /// **'Uses this device’s system voices.'**
  String get readAloudSystemHint;

  /// No description provided for @readAloudDesktopConfig.
  ///
  /// In en, this message translates to:
  /// **'Computer reading configuration'**
  String get readAloudDesktopConfig;

  /// No description provided for @readAloudVoice.
  ///
  /// In en, this message translates to:
  /// **'Voice'**
  String get readAloudVoice;

  /// No description provided for @readAloudConfigHint.
  ///
  /// In en, this message translates to:
  /// **'Edit the voice, style and provider in Speech Generation settings on your computer.'**
  String get readAloudConfigHint;

  /// No description provided for @appTitle.
  ///
  /// In en, this message translates to:
  /// **'Mori'**
  String get appTitle;

  /// No description provided for @navSessions.
  ///
  /// In en, this message translates to:
  /// **'Sessions'**
  String get navSessions;

  /// No description provided for @navSettings.
  ///
  /// In en, this message translates to:
  /// **'Settings'**
  String get navSettings;

  /// No description provided for @connectionReconnecting.
  ///
  /// In en, this message translates to:
  /// **'Connecting to Center Server...'**
  String get connectionReconnecting;

  /// No description provided for @connectionConnected.
  ///
  /// In en, this message translates to:
  /// **'Connected'**
  String get connectionConnected;

  /// No description provided for @connectionLostReconnecting.
  ///
  /// In en, this message translates to:
  /// **'Connection lost. Connecting...'**
  String get connectionLostReconnecting;

  /// No description provided for @connectionLiveChannelDisconnected.
  ///
  /// In en, this message translates to:
  /// **'Live connection disconnected'**
  String get connectionLiveChannelDisconnected;

  /// No description provided for @connectionStillUnreachable.
  ///
  /// In en, this message translates to:
  /// **'Still unable to reach Center Server. Check your network and try again.'**
  String get connectionStillUnreachable;

  /// No description provided for @connectionReconnectBanner.
  ///
  /// In en, this message translates to:
  /// **'Connecting…'**
  String get connectionReconnectBanner;

  /// No description provided for @connectionLostBanner.
  ///
  /// In en, this message translates to:
  /// **'Connection lost'**
  String get connectionLostBanner;

  /// No description provided for @settingsModelConfig.
  ///
  /// In en, this message translates to:
  /// **'Model configuration'**
  String get settingsModelConfig;

  /// No description provided for @settingsSearch.
  ///
  /// In en, this message translates to:
  /// **'Search settings'**
  String get settingsSearch;

  /// No description provided for @settingsNoResults.
  ///
  /// In en, this message translates to:
  /// **'No matching settings'**
  String get settingsNoResults;

  /// No description provided for @settingsComputer.
  ///
  /// In en, this message translates to:
  /// **'Computer & connection'**
  String get settingsComputer;

  /// No description provided for @settingsLook.
  ///
  /// In en, this message translates to:
  /// **'Appearance & language'**
  String get settingsLook;

  /// No description provided for @settingsLookHint.
  ///
  /// In en, this message translates to:
  /// **'Theme, language, thumbnail quality'**
  String get settingsLookHint;

  /// No description provided for @settingsChat.
  ///
  /// In en, this message translates to:
  /// **'Chat & read aloud'**
  String get settingsChat;

  /// No description provided for @settingsChatHint.
  ///
  /// In en, this message translates to:
  /// **'Thinking, input predictions, read aloud'**
  String get settingsChatHint;

  /// No description provided for @settingsNotifications.
  ///
  /// In en, this message translates to:
  /// **'Notifications & Live Activities'**
  String get settingsNotifications;

  /// No description provided for @settingsNotificationsHint.
  ///
  /// In en, this message translates to:
  /// **'Task progress, reply previews'**
  String get settingsNotificationsHint;

  /// No description provided for @settingsRuntime.
  ///
  /// In en, this message translates to:
  /// **'Models & runtime'**
  String get settingsRuntime;

  /// No description provided for @settingsRuntimeHint.
  ///
  /// In en, this message translates to:
  /// **'Models, approvals, context and output'**
  String get settingsRuntimeHint;

  /// No description provided for @settingsTitle.
  ///
  /// In en, this message translates to:
  /// **'Settings'**
  String get settingsTitle;

  /// No description provided for @settingsNotSignedIn.
  ///
  /// In en, this message translates to:
  /// **'Not signed in'**
  String get settingsNotSignedIn;

  /// No description provided for @settingsConnectPcFirst.
  ///
  /// In en, this message translates to:
  /// **'Connect a PC first'**
  String get settingsConnectPcFirst;

  /// No description provided for @settingsAppearance.
  ///
  /// In en, this message translates to:
  /// **'Appearance'**
  String get settingsAppearance;

  /// No description provided for @settingsTheme.
  ///
  /// In en, this message translates to:
  /// **'Theme'**
  String get settingsTheme;

  /// No description provided for @settingsLanguage.
  ///
  /// In en, this message translates to:
  /// **'Language'**
  String get settingsLanguage;

  /// No description provided for @settingsLanguageSystem.
  ///
  /// In en, this message translates to:
  /// **'System'**
  String get settingsLanguageSystem;

  /// No description provided for @settingsLanguageChinese.
  ///
  /// In en, this message translates to:
  /// **'Chinese'**
  String get settingsLanguageChinese;

  /// No description provided for @settingsLanguageEnglish.
  ///
  /// In en, this message translates to:
  /// **'English'**
  String get settingsLanguageEnglish;

  /// No description provided for @settingsShowBilling.
  ///
  /// In en, this message translates to:
  /// **'Show billing'**
  String get settingsShowBilling;

  /// No description provided for @settingsShowBillingSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Show cumulative usage and cost in Composer.'**
  String get settingsShowBillingSubtitle;

  /// No description provided for @settingsComposerPredictions.
  ///
  /// In en, this message translates to:
  /// **'Show composer predictions'**
  String get settingsComposerPredictions;

  /// No description provided for @settingsComposerPredictionsSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Suggest the next message after replies on Codex Login threads. Tap to fill the draft without sending.'**
  String get settingsComposerPredictionsSubtitle;

  /// No description provided for @composerPredictionAccept.
  ///
  /// In en, this message translates to:
  /// **'Use suggestion'**
  String get composerPredictionAccept;

  /// No description provided for @composerPredictionDismiss.
  ///
  /// In en, this message translates to:
  /// **'Dismiss suggestion'**
  String get composerPredictionDismiss;

  /// No description provided for @settingsThumbnailQuality.
  ///
  /// In en, this message translates to:
  /// **'Media thumbnail quality'**
  String get settingsThumbnailQuality;

  /// No description provided for @settingsThumbnailQualityDataSaver.
  ///
  /// In en, this message translates to:
  /// **'Data saver'**
  String get settingsThumbnailQualityDataSaver;

  /// No description provided for @settingsThumbnailQualityBalanced.
  ///
  /// In en, this message translates to:
  /// **'Balanced'**
  String get settingsThumbnailQualityBalanced;

  /// No description provided for @settingsThumbnailQualityHigh.
  ///
  /// In en, this message translates to:
  /// **'High'**
  String get settingsThumbnailQualityHigh;

  /// No description provided for @settingsThumbnailQualityHint.
  ///
  /// In en, this message translates to:
  /// **'Sharper thumbnails in the conversation media gallery use more data. Tap an image to open the original.'**
  String get settingsThumbnailQualityHint;

  /// No description provided for @settingsThumbnailQualityMaxEdge.
  ///
  /// In en, this message translates to:
  /// **'Longest side up to {pixels} px'**
  String settingsThumbnailQualityMaxEdge(int pixels);

  /// No description provided for @settingsThumbnailQualitySaveFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not save thumbnail quality.'**
  String get settingsThumbnailQualitySaveFailed;

  /// No description provided for @settingsThumbnailQualityDesktopUpgrade.
  ///
  /// In en, this message translates to:
  /// **'Update the desktop app to load sharper thumbnails.'**
  String get settingsThumbnailQualityDesktopUpgrade;

  /// No description provided for @settingsThinkingContent.
  ///
  /// In en, this message translates to:
  /// **'Thinking content'**
  String get settingsThinkingContent;

  /// No description provided for @settingsThinkingContentEphemeral.
  ///
  /// In en, this message translates to:
  /// **'Ephemeral'**
  String get settingsThinkingContentEphemeral;

  /// No description provided for @settingsThinkingContentEphemeralHint.
  ///
  /// In en, this message translates to:
  /// **'Shown while generating, then auto-hides.'**
  String get settingsThinkingContentEphemeralHint;

  /// No description provided for @settingsThinkingContentCollapsed.
  ///
  /// In en, this message translates to:
  /// **'Collapsed'**
  String get settingsThinkingContentCollapsed;

  /// No description provided for @settingsThinkingContentCollapsedHint.
  ///
  /// In en, this message translates to:
  /// **'Collapsed when done; expand anytime.'**
  String get settingsThinkingContentCollapsedHint;

  /// No description provided for @settingsThinkingContentExpanded.
  ///
  /// In en, this message translates to:
  /// **'Expanded'**
  String get settingsThinkingContentExpanded;

  /// No description provided for @settingsThinkingContentExpandedHint.
  ///
  /// In en, this message translates to:
  /// **'Expanded when done; collapse anytime.'**
  String get settingsThinkingContentExpandedHint;

  /// No description provided for @settingsThemeSystem.
  ///
  /// In en, this message translates to:
  /// **'System'**
  String get settingsThemeSystem;

  /// No description provided for @settingsThemeDark.
  ///
  /// In en, this message translates to:
  /// **'Dark'**
  String get settingsThemeDark;

  /// No description provided for @settingsThemeLight.
  ///
  /// In en, this message translates to:
  /// **'Light'**
  String get settingsThemeLight;

  /// No description provided for @settingsDefaultMode.
  ///
  /// In en, this message translates to:
  /// **'Default mode'**
  String get settingsDefaultMode;

  /// No description provided for @settingsDefaultModeCaption.
  ///
  /// In en, this message translates to:
  /// **'Composer mode for new sessions'**
  String get settingsDefaultModeCaption;

  /// No description provided for @settingsDefaultBashReviewMode.
  ///
  /// In en, this message translates to:
  /// **'Default approval mode'**
  String get settingsDefaultBashReviewMode;

  /// No description provided for @settingsDefaultBashReviewModeCaption.
  ///
  /// In en, this message translates to:
  /// **'Execution approval mode used by Composer for new sessions'**
  String get settingsDefaultBashReviewModeCaption;

  /// No description provided for @settingsContextWindow.
  ///
  /// In en, this message translates to:
  /// **'Context'**
  String get settingsContextWindow;

  /// No description provided for @settingsContextWindowCaption.
  ///
  /// In en, this message translates to:
  /// **'Global limit for every session; smaller model windows still apply'**
  String get settingsContextWindowCaption;

  /// No description provided for @settingsContextWindowTokens.
  ///
  /// In en, this message translates to:
  /// **'{tokens} tokens'**
  String settingsContextWindowTokens(int tokens);

  /// No description provided for @settingsMaxOutputDynamic.
  ///
  /// In en, this message translates to:
  /// **'Dynamic'**
  String get settingsMaxOutputDynamic;

  /// No description provided for @settingsMaxOutputDynamicCaption.
  ///
  /// In en, this message translates to:
  /// **'Each request uses the effective window − current full input tokens − 1, capped by the model output limit. Input counting follows provider settings; local estimates are not exact.'**
  String get settingsMaxOutputDynamicCaption;

  /// No description provided for @settingsMaxOutput.
  ///
  /// In en, this message translates to:
  /// **'Max output'**
  String get settingsMaxOutput;

  /// No description provided for @settingsMaxOutputCaption.
  ///
  /// In en, this message translates to:
  /// **'Hard ceiling: request max_tokens is min(model config, this limit). Unset models use this default, never above context − 1'**
  String get settingsMaxOutputCaption;

  /// No description provided for @settingsMaxOutputTokens.
  ///
  /// In en, this message translates to:
  /// **'{tokens} tokens'**
  String settingsMaxOutputTokens(int tokens);

  /// No description provided for @settingsSessionDefaults.
  ///
  /// In en, this message translates to:
  /// **'Session defaults'**
  String get settingsSessionDefaults;

  /// No description provided for @settingsAutoConnectDesktop.
  ///
  /// In en, this message translates to:
  /// **'Auto-connect to last PC on launch'**
  String get settingsAutoConnectDesktop;

  /// No description provided for @settingsAutoConnectDesktopSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Connect to your last PC and show the session list, or turn off to show the PC list'**
  String get settingsAutoConnectDesktopSubtitle;

  /// No description provided for @settingsRuntimeConfig.
  ///
  /// In en, this message translates to:
  /// **'Runtime config'**
  String get settingsRuntimeConfig;

  /// No description provided for @settingsModels.
  ///
  /// In en, this message translates to:
  /// **'More models'**
  String get settingsModels;

  /// No description provided for @settingsModelsCaption.
  ///
  /// In en, this message translates to:
  /// **'Default auxiliary, approval, and vision models for new threads'**
  String get settingsModelsCaption;

  /// No description provided for @settingsAccount.
  ///
  /// In en, this message translates to:
  /// **'Account'**
  String get settingsAccount;

  /// No description provided for @settingsSwitchPc.
  ///
  /// In en, this message translates to:
  /// **'Switch PC'**
  String get settingsSwitchPc;

  /// No description provided for @settingsSwitchPcSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Select or pair another Desktop device'**
  String get settingsSwitchPcSubtitle;

  /// No description provided for @setupUnpairPc.
  ///
  /// In en, this message translates to:
  /// **'Remove PC'**
  String get setupUnpairPc;

  /// No description provided for @setupUnpairPcTitle.
  ///
  /// In en, this message translates to:
  /// **'Remove {name} from your account?'**
  String setupUnpairPcTitle(String name);

  /// No description provided for @setupUnpairPcMessage.
  ///
  /// In en, this message translates to:
  /// **'This disconnects the PC from the cloud so phones can no longer control it. You can also remove lost or unreachable computers here.'**
  String get setupUnpairPcMessage;

  /// No description provided for @setupUnpairPcPasswordHint.
  ///
  /// In en, this message translates to:
  /// **'Enter the same account password as Desktop'**
  String get setupUnpairPcPasswordHint;

  /// No description provided for @setupUnpairPcWrongPassword.
  ///
  /// In en, this message translates to:
  /// **'Incorrect password. Try again.'**
  String get setupUnpairPcWrongPassword;

  /// No description provided for @setupUnpairPcPasswordRequired.
  ///
  /// In en, this message translates to:
  /// **'Enter your password.'**
  String get setupUnpairPcPasswordRequired;

  /// No description provided for @setupUnpairPcDone.
  ///
  /// In en, this message translates to:
  /// **'Removed {name} from your account'**
  String setupUnpairPcDone(String name);

  /// No description provided for @authInvalidCredentials.
  ///
  /// In en, this message translates to:
  /// **'Incorrect email or password.'**
  String get authInvalidCredentials;

  /// No description provided for @settingsSignOut.
  ///
  /// In en, this message translates to:
  /// **'Sign out'**
  String get settingsSignOut;

  /// No description provided for @settingsSignedOut.
  ///
  /// In en, this message translates to:
  /// **'Signed out'**
  String get settingsSignedOut;

  /// No description provided for @settingsRealtimeStatus.
  ///
  /// In en, this message translates to:
  /// **'Realtime'**
  String get settingsRealtimeStatus;

  /// No description provided for @settingsRealtimeConnected.
  ///
  /// In en, this message translates to:
  /// **'Connected'**
  String get settingsRealtimeConnected;

  /// No description provided for @settingsRealtimeConnecting.
  ///
  /// In en, this message translates to:
  /// **'Connecting…'**
  String get settingsRealtimeConnecting;

  /// No description provided for @settingsRealtimeDisconnected.
  ///
  /// In en, this message translates to:
  /// **'Disconnected'**
  String get settingsRealtimeDisconnected;

  /// No description provided for @settingsRealtimeError.
  ///
  /// In en, this message translates to:
  /// **'Error'**
  String get settingsRealtimeError;

  /// No description provided for @sessionModeAgentDescription.
  ///
  /// In en, this message translates to:
  /// **'Handle tasks directly and call enabled subagents when needed.'**
  String get sessionModeAgentDescription;

  /// No description provided for @sessionModePlanDescription.
  ///
  /// In en, this message translates to:
  /// **'Create a plan and wait for approval before executing it.'**
  String get sessionModePlanDescription;

  /// No description provided for @sessionModeAskDescription.
  ///
  /// In en, this message translates to:
  /// **'Answer and explore code without changing files or running commands.'**
  String get sessionModeAskDescription;

  /// No description provided for @composerSessionModePrompt.
  ///
  /// In en, this message translates to:
  /// **'How do you want to work?'**
  String get composerSessionModePrompt;

  /// No description provided for @composerSessionModeLocked.
  ///
  /// In en, this message translates to:
  /// **'This conversation is running, so the work mode can\'t be changed.'**
  String get composerSessionModeLocked;

  /// No description provided for @relativeTimeJustNow.
  ///
  /// In en, this message translates to:
  /// **'Just now'**
  String get relativeTimeJustNow;

  /// No description provided for @relativeTimeMinutes.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 minute} other{{count} minutes}}'**
  String relativeTimeMinutes(int count);

  /// No description provided for @relativeTimeHours.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 hour} other{{count} hours}}'**
  String relativeTimeHours(int count);

  /// No description provided for @relativeTimeDays.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 day} other{{count} days}}'**
  String relativeTimeDays(int count);

  /// No description provided for @relativeTimeWeeks.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 week} other{{count} weeks}}'**
  String relativeTimeWeeks(int count);

  /// No description provided for @relativeTimeMonths.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 month} other{{count} months}}'**
  String relativeTimeMonths(int count);

  /// No description provided for @relativeTimeYears.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 year} other{{count} years}}'**
  String relativeTimeYears(int count);

  /// No description provided for @commonCancel.
  ///
  /// In en, this message translates to:
  /// **'Cancel'**
  String get commonCancel;

  /// No description provided for @commonSave.
  ///
  /// In en, this message translates to:
  /// **'Save'**
  String get commonSave;

  /// No description provided for @commonClose.
  ///
  /// In en, this message translates to:
  /// **'Close'**
  String get commonClose;

  /// No description provided for @commonRetry.
  ///
  /// In en, this message translates to:
  /// **'Retry'**
  String get commonRetry;

  /// No description provided for @commonSubmit.
  ///
  /// In en, this message translates to:
  /// **'Submit'**
  String get commonSubmit;

  /// No description provided for @commonProcessing.
  ///
  /// In en, this message translates to:
  /// **'Processing...'**
  String get commonProcessing;

  /// No description provided for @commonExpand.
  ///
  /// In en, this message translates to:
  /// **'Expand'**
  String get commonExpand;

  /// No description provided for @commonCollapse.
  ///
  /// In en, this message translates to:
  /// **'Collapse'**
  String get commonCollapse;

  /// No description provided for @commonBack.
  ///
  /// In en, this message translates to:
  /// **'Back'**
  String get commonBack;

  /// No description provided for @commonRefresh.
  ///
  /// In en, this message translates to:
  /// **'Refresh status'**
  String get commonRefresh;

  /// No description provided for @commonDelete.
  ///
  /// In en, this message translates to:
  /// **'Delete'**
  String get commonDelete;

  /// No description provided for @commonEnable.
  ///
  /// In en, this message translates to:
  /// **'Enable'**
  String get commonEnable;

  /// No description provided for @commonEnabled.
  ///
  /// In en, this message translates to:
  /// **'Enabled'**
  String get commonEnabled;

  /// No description provided for @commonDisabled.
  ///
  /// In en, this message translates to:
  /// **'Disabled'**
  String get commonDisabled;

  /// No description provided for @commonNotConfigured.
  ///
  /// In en, this message translates to:
  /// **'Not configured'**
  String get commonNotConfigured;

  /// No description provided for @commonUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Unavailable'**
  String get commonUnavailable;

  /// No description provided for @commonLoading.
  ///
  /// In en, this message translates to:
  /// **'Loading...'**
  String get commonLoading;

  /// No description provided for @filePreviewUnsupported.
  ///
  /// In en, this message translates to:
  /// **'Preview not supported'**
  String get filePreviewUnsupported;

  /// No description provided for @filePreviewLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed to load file'**
  String get filePreviewLoadFailed;

  /// No description provided for @filePreviewResourceFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed to load linked resource'**
  String get filePreviewResourceFailed;

  /// No description provided for @filePreviewTooLarge.
  ///
  /// In en, this message translates to:
  /// **'File is too large to preview'**
  String get filePreviewTooLarge;

  /// No description provided for @filePreviewTextTooLarge.
  ///
  /// In en, this message translates to:
  /// **'Text file is too large to preview'**
  String get filePreviewTextTooLarge;

  /// No description provided for @filePreviewEmpty.
  ///
  /// In en, this message translates to:
  /// **'File is empty'**
  String get filePreviewEmpty;

  /// No description provided for @filePreviewDecodeFailed.
  ///
  /// In en, this message translates to:
  /// **'The file could not be decoded'**
  String get filePreviewDecodeFailed;

  /// No description provided for @filePreviewSource.
  ///
  /// In en, this message translates to:
  /// **'Source'**
  String get filePreviewSource;

  /// No description provided for @filePreviewRendered.
  ///
  /// In en, this message translates to:
  /// **'Preview'**
  String get filePreviewRendered;

  /// No description provided for @filePreviewNoContext.
  ///
  /// In en, this message translates to:
  /// **'This conversation has no file directory'**
  String get filePreviewNoContext;

  /// No description provided for @filePreviewDirectoryEmpty.
  ///
  /// In en, this message translates to:
  /// **'Folder is empty'**
  String get filePreviewDirectoryEmpty;

  /// No description provided for @commonOnline.
  ///
  /// In en, this message translates to:
  /// **'Online'**
  String get commonOnline;

  /// No description provided for @commonOffline.
  ///
  /// In en, this message translates to:
  /// **'Offline'**
  String get commonOffline;

  /// No description provided for @commonChecking.
  ///
  /// In en, this message translates to:
  /// **'Checking'**
  String get commonChecking;

  /// No description provided for @commonNotSelected.
  ///
  /// In en, this message translates to:
  /// **'Not selected'**
  String get commonNotSelected;

  /// No description provided for @toolbarSearch.
  ///
  /// In en, this message translates to:
  /// **'Search sessions and projects'**
  String get toolbarSearch;

  /// No description provided for @toolbarOpenProject.
  ///
  /// In en, this message translates to:
  /// **'Open project'**
  String get toolbarOpenProject;

  /// No description provided for @toolbarSwitchPc.
  ///
  /// In en, this message translates to:
  /// **'Switch PC'**
  String get toolbarSwitchPc;

  /// No description provided for @threadsTitle.
  ///
  /// In en, this message translates to:
  /// **'Sessions'**
  String get threadsTitle;

  /// No description provided for @threadNew.
  ///
  /// In en, this message translates to:
  /// **'New session'**
  String get threadNew;

  /// No description provided for @threadTitleGenerating.
  ///
  /// In en, this message translates to:
  /// **'Generating title…'**
  String get threadTitleGenerating;

  /// No description provided for @threadMore.
  ///
  /// In en, this message translates to:
  /// **'More'**
  String get threadMore;

  /// No description provided for @threadAttentionTitle.
  ///
  /// In en, this message translates to:
  /// **'Needs attention'**
  String get threadAttentionTitle;

  /// No description provided for @threadAttentionEmpty.
  ///
  /// In en, this message translates to:
  /// **'No sessions need action'**
  String get threadAttentionEmpty;

  /// No description provided for @threadAttentionPlan.
  ///
  /// In en, this message translates to:
  /// **'Plan approval'**
  String get threadAttentionPlan;

  /// No description provided for @threadAttentionBash.
  ///
  /// In en, this message translates to:
  /// **'Action approval'**
  String get threadAttentionBash;

  /// No description provided for @threadBackToBottom.
  ///
  /// In en, this message translates to:
  /// **'Back to bottom'**
  String get threadBackToBottom;

  /// No description provided for @threadWorkspaceCopied.
  ///
  /// In en, this message translates to:
  /// **'Working directory copied'**
  String get threadWorkspaceCopied;

  /// No description provided for @threadNoSessions.
  ///
  /// In en, this message translates to:
  /// **'No sessions'**
  String get threadNoSessions;

  /// No description provided for @threadsLoadFailedTitle.
  ///
  /// In en, this message translates to:
  /// **'Couldn\'t load sessions'**
  String get threadsLoadFailedTitle;

  /// No description provided for @threadSearchHint.
  ///
  /// In en, this message translates to:
  /// **'Search session titles or projects'**
  String get threadSearchHint;

  /// No description provided for @threadSearchClear.
  ///
  /// In en, this message translates to:
  /// **'Clear'**
  String get threadSearchClear;

  /// No description provided for @threadSearchRunning.
  ///
  /// In en, this message translates to:
  /// **'Running'**
  String get threadSearchRunning;

  /// No description provided for @threadSearchSessions.
  ///
  /// In en, this message translates to:
  /// **'Sessions'**
  String get threadSearchSessions;

  /// No description provided for @threadSearchProjects.
  ///
  /// In en, this message translates to:
  /// **'Projects'**
  String get threadSearchProjects;

  /// No description provided for @threadSearchNoResults.
  ///
  /// In en, this message translates to:
  /// **'No matching sessions or projects'**
  String get threadSearchNoResults;

  /// No description provided for @projectFallbackName.
  ///
  /// In en, this message translates to:
  /// **'Project'**
  String get projectFallbackName;

  /// No description provided for @projectNoProjects.
  ///
  /// In en, this message translates to:
  /// **'No projects yet'**
  String get projectNoProjects;

  /// No description provided for @projectNoProjectsHint.
  ///
  /// In en, this message translates to:
  /// **'Open a project from the top right and enter a path on Desktop to begin.'**
  String get projectNoProjectsHint;

  /// No description provided for @projectOpen.
  ///
  /// In en, this message translates to:
  /// **'Open project'**
  String get projectOpen;

  /// No description provided for @projectOpening.
  ///
  /// In en, this message translates to:
  /// **'Reading Desktop folders...'**
  String get projectOpening;

  /// No description provided for @projectOpenCurrentFolder.
  ///
  /// In en, this message translates to:
  /// **'Open current folder'**
  String get projectOpenCurrentFolder;

  /// No description provided for @projectNoSubfolders.
  ///
  /// In en, this message translates to:
  /// **'This folder has no subfolders'**
  String get projectNoSubfolders;

  /// No description provided for @projectParentFolder.
  ///
  /// In en, this message translates to:
  /// **'Parent folder'**
  String get projectParentFolder;

  /// No description provided for @projectOpened.
  ///
  /// In en, this message translates to:
  /// **'Project opened'**
  String get projectOpened;

  /// No description provided for @projectPin.
  ///
  /// In en, this message translates to:
  /// **'Pin'**
  String get projectPin;

  /// No description provided for @projectUnpin.
  ///
  /// In en, this message translates to:
  /// **'Unpin'**
  String get projectUnpin;

  /// No description provided for @projectRemove.
  ///
  /// In en, this message translates to:
  /// **'Remove project'**
  String get projectRemove;

  /// No description provided for @projectNoPcSelected.
  ///
  /// In en, this message translates to:
  /// **'No PC selected'**
  String get projectNoPcSelected;

  /// No description provided for @approvalReject.
  ///
  /// In en, this message translates to:
  /// **'Reject'**
  String get approvalReject;

  /// No description provided for @approvalApprove.
  ///
  /// In en, this message translates to:
  /// **'Approve'**
  String get approvalApprove;

  /// No description provided for @approvalApproveExecution.
  ///
  /// In en, this message translates to:
  /// **'Approve execution'**
  String get approvalApproveExecution;

  /// No description provided for @approvalPlanTitle.
  ///
  /// In en, this message translates to:
  /// **'Plan approval'**
  String get approvalPlanTitle;

  /// No description provided for @approvalUserRequest.
  ///
  /// In en, this message translates to:
  /// **'User request'**
  String get approvalUserRequest;

  /// No description provided for @approvalAnalysis.
  ///
  /// In en, this message translates to:
  /// **'Analysis'**
  String get approvalAnalysis;

  /// No description provided for @approvalPlan.
  ///
  /// In en, this message translates to:
  /// **'Plan'**
  String get approvalPlan;

  /// No description provided for @approvalToolReadTitle.
  ///
  /// In en, this message translates to:
  /// **'Tool read approval'**
  String get approvalToolReadTitle;

  /// No description provided for @approvalBashTitle.
  ///
  /// In en, this message translates to:
  /// **'Bash execution approval'**
  String get approvalBashTitle;

  /// No description provided for @approvalNeedsClarification.
  ///
  /// In en, this message translates to:
  /// **'Clarification needed'**
  String get approvalNeedsClarification;

  /// No description provided for @approvalClarificationPrevious.
  ///
  /// In en, this message translates to:
  /// **'Previous question'**
  String get approvalClarificationPrevious;

  /// No description provided for @approvalClarificationNext.
  ///
  /// In en, this message translates to:
  /// **'Next question'**
  String get approvalClarificationNext;

  /// No description provided for @approvalClarificationRecommended.
  ///
  /// In en, this message translates to:
  /// **'Recommended'**
  String get approvalClarificationRecommended;

  /// No description provided for @approvalClarificationCustomLabel.
  ///
  /// In en, this message translates to:
  /// **'Other (write an answer)'**
  String get approvalClarificationCustomLabel;

  /// No description provided for @approvalClarificationCustomDescription.
  ///
  /// In en, this message translates to:
  /// **'Enter your own answer.'**
  String get approvalClarificationCustomDescription;

  /// No description provided for @approvalClarificationCustomHint.
  ///
  /// In en, this message translates to:
  /// **'Type your answer'**
  String get approvalClarificationCustomHint;

  /// No description provided for @approvalClarificationCompleteSelection.
  ///
  /// In en, this message translates to:
  /// **'Confirm'**
  String get approvalClarificationCompleteSelection;

  /// No description provided for @approvalClarificationRequired.
  ///
  /// In en, this message translates to:
  /// **' (Required)'**
  String get approvalClarificationRequired;

  /// No description provided for @approvalClarificationEmptySelection.
  ///
  /// In en, this message translates to:
  /// **'Submit empty list'**
  String get approvalClarificationEmptySelection;

  /// No description provided for @approvalClarificationSupplementalDetails.
  ///
  /// In en, this message translates to:
  /// **'Other'**
  String get approvalClarificationSupplementalDetails;

  /// No description provided for @approvalSeverityCritical.
  ///
  /// In en, this message translates to:
  /// **'Critical'**
  String get approvalSeverityCritical;

  /// No description provided for @approvalSeverityHigh.
  ///
  /// In en, this message translates to:
  /// **'High'**
  String get approvalSeverityHigh;

  /// No description provided for @approvalSeverityMedium.
  ///
  /// In en, this message translates to:
  /// **'Medium'**
  String get approvalSeverityMedium;

  /// No description provided for @approvalSeverityLow.
  ///
  /// In en, this message translates to:
  /// **'Low'**
  String get approvalSeverityLow;

  /// No description provided for @approvalSkip.
  ///
  /// In en, this message translates to:
  /// **'Skip'**
  String get approvalSkip;

  /// No description provided for @approvalYes.
  ///
  /// In en, this message translates to:
  /// **'Yes'**
  String get approvalYes;

  /// No description provided for @approvalImplementPlan.
  ///
  /// In en, this message translates to:
  /// **'Implementation plan'**
  String get approvalImplementPlan;

  /// No description provided for @approvalPlanExpand.
  ///
  /// In en, this message translates to:
  /// **'Expand plan'**
  String get approvalPlanExpand;

  /// No description provided for @approvalPlanCollapse.
  ///
  /// In en, this message translates to:
  /// **'Collapse plan'**
  String get approvalPlanCollapse;

  /// No description provided for @approvalLastRunFailed.
  ///
  /// In en, this message translates to:
  /// **'Last run failed'**
  String get approvalLastRunFailed;

  /// No description provided for @approvalIgnore.
  ///
  /// In en, this message translates to:
  /// **'Ignore'**
  String get approvalIgnore;

  /// No description provided for @approvalExecutePlan.
  ///
  /// In en, this message translates to:
  /// **'Execute plan ↵'**
  String get approvalExecutePlan;

  /// No description provided for @approvalSubmitEnter.
  ///
  /// In en, this message translates to:
  /// **'Submit ↵'**
  String get approvalSubmitEnter;

  /// No description provided for @approvalReviewEvidence.
  ///
  /// In en, this message translates to:
  /// **'Review evidence'**
  String get approvalReviewEvidence;

  /// No description provided for @approvalAutoReviewFailedTitle.
  ///
  /// In en, this message translates to:
  /// **'Automatic approval declined'**
  String get approvalAutoReviewFailedTitle;

  /// No description provided for @approvalAutoReviewFailedHint.
  ///
  /// In en, this message translates to:
  /// **'Read the reviewer’s risk explanation before approving.'**
  String get approvalAutoReviewFailedHint;

  /// No description provided for @approvalAutoReviewErrorTitle.
  ///
  /// In en, this message translates to:
  /// **'Automatic approval request failed'**
  String get approvalAutoReviewErrorTitle;

  /// No description provided for @approvalAutoReviewErrorHint.
  ///
  /// In en, this message translates to:
  /// **'The reviewer did not return a valid result; escalated to a human. Raw error below.'**
  String get approvalAutoReviewErrorHint;

  /// No description provided for @composerAddImage.
  ///
  /// In en, this message translates to:
  /// **'Add image'**
  String get composerAddImage;

  /// No description provided for @composerImage.
  ///
  /// In en, this message translates to:
  /// **'Image'**
  String get composerImage;

  /// No description provided for @composerFile.
  ///
  /// In en, this message translates to:
  /// **'File'**
  String get composerFile;

  /// No description provided for @composerPlusModeSection.
  ///
  /// In en, this message translates to:
  /// **'Modes and session'**
  String get composerPlusModeSection;

  /// No description provided for @composerPlusActionSection.
  ///
  /// In en, this message translates to:
  /// **'Add and actions'**
  String get composerPlusActionSection;

  /// No description provided for @composerPlusConfigSection.
  ///
  /// In en, this message translates to:
  /// **'Configuration'**
  String get composerPlusConfigSection;

  /// No description provided for @composerPlusPlanHint.
  ///
  /// In en, this message translates to:
  /// **'Plan the steps before making changes'**
  String get composerPlusPlanHint;

  /// No description provided for @composerPlusAskHint.
  ///
  /// In en, this message translates to:
  /// **'Ask questions and analyze without editing files'**
  String get composerPlusAskHint;

  /// No description provided for @composerPlusImageHint.
  ///
  /// In en, this message translates to:
  /// **'Attach designs, screenshots or local images'**
  String get composerPlusImageHint;

  /// No description provided for @composerPlusFileHint.
  ///
  /// In en, this message translates to:
  /// **'Upload a file from this device or a cloud drive'**
  String get composerPlusFileHint;

  /// No description provided for @composerPlusScheduleHint.
  ///
  /// In en, this message translates to:
  /// **'Send later or repeat in this conversation'**
  String get composerPlusScheduleHint;

  /// No description provided for @composerPlusFirstMessageHint.
  ///
  /// In en, this message translates to:
  /// **'Send the first message at a scheduled time'**
  String get composerPlusFirstMessageHint;

  /// No description provided for @composerPlusConfigHint.
  ///
  /// In en, this message translates to:
  /// **'Main agent, prompt and models'**
  String get composerPlusConfigHint;

  /// No description provided for @composerPlusIntegrationsHint.
  ///
  /// In en, this message translates to:
  /// **'Built-in browser, computer use and more'**
  String get composerPlusIntegrationsHint;

  /// No description provided for @composerPlusMcpHint.
  ///
  /// In en, this message translates to:
  /// **'Connect external services and tools'**
  String get composerPlusMcpHint;

  /// No description provided for @composerPlusSkillsHint.
  ///
  /// In en, this message translates to:
  /// **'Choose skills for this conversation'**
  String get composerPlusSkillsHint;

  /// No description provided for @composerPlusSubagentsHint.
  ///
  /// In en, this message translates to:
  /// **'Choose roles and models for this conversation'**
  String get composerPlusSubagentsHint;

  /// No description provided for @composerPlusEnabled.
  ///
  /// In en, this message translates to:
  /// **'Enabled'**
  String get composerPlusEnabled;

  /// No description provided for @composerPlusBack.
  ///
  /// In en, this message translates to:
  /// **'Back to menu'**
  String get composerPlusBack;

  /// No description provided for @composerPrimaryAgent.
  ///
  /// In en, this message translates to:
  /// **'Main agent'**
  String get composerPrimaryAgent;

  /// No description provided for @composerRuntimeConfig.
  ///
  /// In en, this message translates to:
  /// **'Runtime config'**
  String get composerRuntimeConfig;

  /// No description provided for @composerPlusMenu.
  ///
  /// In en, this message translates to:
  /// **'More'**
  String get composerPlusMenu;

  /// No description provided for @composerExitSessionMode.
  ///
  /// In en, this message translates to:
  /// **'Exit {mode}'**
  String composerExitSessionMode(String mode);

  /// No description provided for @composerMcpServers.
  ///
  /// In en, this message translates to:
  /// **'MCP Servers'**
  String get composerMcpServers;

  /// No description provided for @composerSpeechRecognition.
  ///
  /// In en, this message translates to:
  /// **'Speech recognition'**
  String get composerSpeechRecognition;

  /// No description provided for @composerVoiceInput.
  ///
  /// In en, this message translates to:
  /// **'Voice input'**
  String get composerVoiceInput;

  /// No description provided for @composerVoiceInputFailed.
  ///
  /// In en, this message translates to:
  /// **'Voice recognition failed'**
  String get composerVoiceInputFailed;

  /// No description provided for @composerStopVoiceInput.
  ///
  /// In en, this message translates to:
  /// **'Stop voice input'**
  String get composerStopVoiceInput;

  /// No description provided for @composerNoSpeech.
  ///
  /// In en, this message translates to:
  /// **'No speech recognized'**
  String get composerNoSpeech;

  /// No description provided for @composerSendHint.
  ///
  /// In en, this message translates to:
  /// **'Send a message...'**
  String get composerSendHint;

  /// No description provided for @composerSendScheduled.
  ///
  /// In en, this message translates to:
  /// **'Schedule send'**
  String get composerSendScheduled;

  /// No description provided for @composerSendQueue.
  ///
  /// In en, this message translates to:
  /// **'Queue'**
  String get composerSendQueue;

  /// No description provided for @composerSendSteer.
  ///
  /// In en, this message translates to:
  /// **'Guide direction'**
  String get composerSendSteer;

  /// No description provided for @composerFollowUp.
  ///
  /// In en, this message translates to:
  /// **'Follow up'**
  String get composerFollowUp;

  /// No description provided for @composerRequestChanges.
  ///
  /// In en, this message translates to:
  /// **'Request changes'**
  String get composerRequestChanges;

  /// No description provided for @composerPendingImage.
  ///
  /// In en, this message translates to:
  /// **'Pending image {index}'**
  String composerPendingImage(int index);

  /// No description provided for @composerRemoveImage.
  ///
  /// In en, this message translates to:
  /// **'Remove image {index}'**
  String composerRemoveImage(int index);

  /// No description provided for @voiceListening.
  ///
  /// In en, this message translates to:
  /// **'Listening'**
  String get voiceListening;

  /// No description provided for @voiceTapToStop.
  ///
  /// In en, this message translates to:
  /// **'Tap anywhere when you are done'**
  String get voiceTapToStop;

  /// No description provided for @voiceStop.
  ///
  /// In en, this message translates to:
  /// **'Stop'**
  String get voiceStop;

  /// No description provided for @setupConnectPc.
  ///
  /// In en, this message translates to:
  /// **'Connection'**
  String get setupConnectPc;

  /// No description provided for @setupPrevious.
  ///
  /// In en, this message translates to:
  /// **'Previous'**
  String get setupPrevious;

  /// No description provided for @setupNext.
  ///
  /// In en, this message translates to:
  /// **'Next'**
  String get setupNext;

  /// No description provided for @setupEnterApp.
  ///
  /// In en, this message translates to:
  /// **'Enter app'**
  String get setupEnterApp;

  /// No description provided for @setupTestConnection.
  ///
  /// In en, this message translates to:
  /// **'Test connection'**
  String get setupTestConnection;

  /// No description provided for @setupRetestConnection.
  ///
  /// In en, this message translates to:
  /// **'Test again'**
  String get setupRetestConnection;

  /// No description provided for @setupConnectionError.
  ///
  /// In en, this message translates to:
  /// **'Connection error'**
  String get setupConnectionError;

  /// No description provided for @setupRetryConnection.
  ///
  /// In en, this message translates to:
  /// **'Retry connection'**
  String get setupRetryConnection;

  /// No description provided for @setupCompleteServerFirst.
  ///
  /// In en, this message translates to:
  /// **'Configure the server first'**
  String get setupCompleteServerFirst;

  /// No description provided for @setupLogin.
  ///
  /// In en, this message translates to:
  /// **'Sign in'**
  String get setupLogin;

  /// No description provided for @setupRegister.
  ///
  /// In en, this message translates to:
  /// **'Register'**
  String get setupRegister;

  /// No description provided for @setupEmail.
  ///
  /// In en, this message translates to:
  /// **'Email'**
  String get setupEmail;

  /// No description provided for @setupPassword.
  ///
  /// In en, this message translates to:
  /// **'Password'**
  String get setupPassword;

  /// No description provided for @setupRegisterAndLogin.
  ///
  /// In en, this message translates to:
  /// **'Register and sign in'**
  String get setupRegisterAndLogin;

  /// No description provided for @setupPairingCode.
  ///
  /// In en, this message translates to:
  /// **'Pairing code'**
  String get setupPairingCode;

  /// No description provided for @setupPairingCodeHint.
  ///
  /// In en, this message translates to:
  /// **'8 characters'**
  String get setupPairingCodeHint;

  /// No description provided for @setupScan.
  ///
  /// In en, this message translates to:
  /// **'Scan'**
  String get setupScan;

  /// No description provided for @setupBind.
  ///
  /// In en, this message translates to:
  /// **'Pair'**
  String get setupBind;

  /// No description provided for @setupCompleteLoginFirst.
  ///
  /// In en, this message translates to:
  /// **'Sign in first'**
  String get setupCompleteLoginFirst;

  /// No description provided for @setupBindPcFirst.
  ///
  /// In en, this message translates to:
  /// **'Sign in first'**
  String get setupBindPcFirst;

  /// No description provided for @setupNoBoundDevices.
  ///
  /// In en, this message translates to:
  /// **'No registered PCs'**
  String get setupNoBoundDevices;

  /// No description provided for @setupNoRegisteredPcs.
  ///
  /// In en, this message translates to:
  /// **'No PCs have signed in on this account yet. Sign in on Desktop with the same account first.'**
  String get setupNoRegisteredPcs;

  /// No description provided for @setupScanPcCode.
  ///
  /// In en, this message translates to:
  /// **'Connect your computer'**
  String get setupScanPcCode;

  /// No description provided for @setupScanPcCodeHint.
  ///
  /// In en, this message translates to:
  /// **'Open Settings → Connect in Mori on your computer, choose a connection method, then scan the code.'**
  String get setupScanPcCodeHint;

  /// No description provided for @directUnreachable.
  ///
  /// In en, this message translates to:
  /// **'Cannot reach this computer. Check Tailscale on both devices and make sure direct access is enabled.'**
  String get directUnreachable;

  /// No description provided for @directIdentityChanged.
  ///
  /// In en, this message translates to:
  /// **'The computer certificate changed. Verify the computer and pair again.'**
  String get directIdentityChanged;

  /// No description provided for @directExpired.
  ///
  /// In en, this message translates to:
  /// **'This code has expired. Generate a new one on the computer.'**
  String get directExpired;

  /// No description provided for @directInterrupted.
  ///
  /// In en, this message translates to:
  /// **'Direct connection interrupted. Check your network and try again.'**
  String get directInterrupted;

  /// No description provided for @directIncompatible.
  ///
  /// In en, this message translates to:
  /// **'Update Mori on both devices and scan a new code.'**
  String get directIncompatible;

  /// No description provided for @directEnterLink.
  ///
  /// In en, this message translates to:
  /// **'Paste pairing link'**
  String get directEnterLink;

  /// No description provided for @directLinkHint.
  ///
  /// In en, this message translates to:
  /// **'Copy the link from Connect → Tailscale → Pair phone on your computer. Leave the pairing window open.'**
  String get directLinkHint;

  /// No description provided for @directInvalidLink.
  ///
  /// In en, this message translates to:
  /// **'Enter a complete Mori pairing link.'**
  String get directInvalidLink;

  /// No description provided for @directEditAddress.
  ///
  /// In en, this message translates to:
  /// **'Edit address'**
  String get directEditAddress;

  /// No description provided for @directEditHint.
  ///
  /// In en, this message translates to:
  /// **'Enter this computer’s new Tailscale IPv4 or full .ts.net name. Changes are saved only after verification.'**
  String get directEditHint;

  /// No description provided for @directInvalidAddress.
  ///
  /// In en, this message translates to:
  /// **'Enter a valid address without a port.'**
  String get directInvalidAddress;

  /// No description provided for @directConnect.
  ///
  /// In en, this message translates to:
  /// **'Connect'**
  String get directConnect;

  /// No description provided for @directCloudSetup.
  ///
  /// In en, this message translates to:
  /// **'Set up a Supabase account and cloud sync manually'**
  String get directCloudSetup;

  /// No description provided for @directPending.
  ///
  /// In en, this message translates to:
  /// **'Pairing unconfirmed. Tap to retry.'**
  String get directPending;

  /// No description provided for @directChooseRoute.
  ///
  /// In en, this message translates to:
  /// **'Choose a connection'**
  String get directChooseRoute;

  /// No description provided for @directRouteHint.
  ///
  /// In en, this message translates to:
  /// **'Remote control will use only the selected connection.'**
  String get directRouteHint;

  /// No description provided for @directComputers.
  ///
  /// In en, this message translates to:
  /// **'Paired computers'**
  String get directComputers;

  /// No description provided for @directForget.
  ///
  /// In en, this message translates to:
  /// **'Forget computer'**
  String get directForget;

  /// No description provided for @directForgetHint.
  ///
  /// In en, this message translates to:
  /// **'Remove the saved credential from this phone. To revoke access, manage authorized phones in the Tailscale card on your computer.'**
  String get directForgetHint;

  /// No description provided for @directRevoked.
  ///
  /// In en, this message translates to:
  /// **'Access revoked. Scan a new code to pair again.'**
  String get directRevoked;

  /// No description provided for @setupDirectHint.
  ///
  /// In en, this message translates to:
  /// **'Connect on the same tailnet without a Mori account'**
  String get setupDirectHint;

  /// No description provided for @setupCloudHint.
  ///
  /// In en, this message translates to:
  /// **'Sign in for remote control and cloud settings sync'**
  String get setupCloudHint;

  /// No description provided for @setupScanConnect.
  ///
  /// In en, this message translates to:
  /// **'Scan QR code'**
  String get setupScanConnect;

  /// No description provided for @setupManualConfiguration.
  ///
  /// In en, this message translates to:
  /// **'Manual setup'**
  String get setupManualConfiguration;

  /// No description provided for @setupSelectPc.
  ///
  /// In en, this message translates to:
  /// **'Select PC'**
  String get setupSelectPc;

  /// No description provided for @setupSelectPcHint.
  ///
  /// In en, this message translates to:
  /// **'Select a signed-in Desktop to enter the app. Scanning only connects the server.'**
  String get setupSelectPcHint;

  /// No description provided for @setupCurrent.
  ///
  /// In en, this message translates to:
  /// **'Current'**
  String get setupCurrent;

  /// No description provided for @setupBound.
  ///
  /// In en, this message translates to:
  /// **'Connected'**
  String get setupBound;

  /// No description provided for @setupSelectOnlinePcFirst.
  ///
  /// In en, this message translates to:
  /// **'Select an online PC before entering the app'**
  String get setupSelectOnlinePcFirst;

  /// No description provided for @setupBindNewPc.
  ///
  /// In en, this message translates to:
  /// **'Scan to connect'**
  String get setupBindNewPc;

  /// No description provided for @pairingScanTitle.
  ///
  /// In en, this message translates to:
  /// **'Scan connect code'**
  String get pairingScanTitle;

  /// No description provided for @pairingScanHint.
  ///
  /// In en, this message translates to:
  /// **'Place the QR code from Connect on Desktop inside the frame'**
  String get pairingScanHint;

  /// No description provided for @pairingTorchOn.
  ///
  /// In en, this message translates to:
  /// **'Turn flashlight on'**
  String get pairingTorchOn;

  /// No description provided for @pairingTorchOff.
  ///
  /// In en, this message translates to:
  /// **'Turn flashlight off'**
  String get pairingTorchOff;

  /// No description provided for @setupWizardServerTitle.
  ///
  /// In en, this message translates to:
  /// **'Configure Supabase'**
  String get setupWizardServerTitle;

  /// No description provided for @setupWizardLoginTitle.
  ///
  /// In en, this message translates to:
  /// **'Register / Sign in'**
  String get setupWizardLoginTitle;

  /// No description provided for @setupWizardBindTitle.
  ///
  /// In en, this message translates to:
  /// **'Discover PC'**
  String get setupWizardBindTitle;

  /// No description provided for @setupWizardSelectTitle.
  ///
  /// In en, this message translates to:
  /// **'Select PC'**
  String get setupWizardSelectTitle;

  /// No description provided for @setupWizardServerSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Enter your Supabase project URL and anon key'**
  String get setupWizardServerSubtitle;

  /// No description provided for @setupWizardLoginSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Sign in and register this phone as a mobile device'**
  String get setupWizardLoginSubtitle;

  /// No description provided for @setupWizardBindSubtitle.
  ///
  /// In en, this message translates to:
  /// **'After sign-in, PCs on the same account appear automatically'**
  String get setupWizardBindSubtitle;

  /// No description provided for @setupWizardSelectSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Select the PC you want to control remotely'**
  String get setupWizardSelectSubtitle;

  /// No description provided for @setupWizardServerShort.
  ///
  /// In en, this message translates to:
  /// **'Supabase'**
  String get setupWizardServerShort;

  /// No description provided for @setupWizardAccountShort.
  ///
  /// In en, this message translates to:
  /// **'Account'**
  String get setupWizardAccountShort;

  /// No description provided for @setupWizardPairShort.
  ///
  /// In en, this message translates to:
  /// **'Discover'**
  String get setupWizardPairShort;

  /// No description provided for @setupStatusServerReachable.
  ///
  /// In en, this message translates to:
  /// **'Supabase reachable'**
  String get setupStatusServerReachable;

  /// No description provided for @setupStatusServerHelp.
  ///
  /// In en, this message translates to:
  /// **'Check the project URL, anon key, and network'**
  String get setupStatusServerHelp;

  /// No description provided for @setupStatusAccountDevice.
  ///
  /// In en, this message translates to:
  /// **'Account and mobile device'**
  String get setupStatusAccountDevice;

  /// No description provided for @setupStatusRegisteringDevice.
  ///
  /// In en, this message translates to:
  /// **'Registering this device...'**
  String get setupStatusRegisteringDevice;

  /// No description provided for @setupStatusLiveChannel.
  ///
  /// In en, this message translates to:
  /// **'Live channel (Realtime)'**
  String get setupStatusLiveChannel;

  /// No description provided for @setupStatusCenterConnected.
  ///
  /// In en, this message translates to:
  /// **'Connected to Supabase'**
  String get setupStatusCenterConnected;

  /// No description provided for @setupSupabaseUrlLabel.
  ///
  /// In en, this message translates to:
  /// **'Supabase URL'**
  String get setupSupabaseUrlLabel;

  /// No description provided for @setupSupabaseUrlHint.
  ///
  /// In en, this message translates to:
  /// **'https://xxxx.supabase.co'**
  String get setupSupabaseUrlHint;

  /// No description provided for @setupAnonKeyLabel.
  ///
  /// In en, this message translates to:
  /// **'Anon key'**
  String get setupAnonKeyLabel;

  /// No description provided for @setupAnonKeyHint.
  ///
  /// In en, this message translates to:
  /// **'Public anon key (not service_role)'**
  String get setupAnonKeyHint;

  /// No description provided for @setupAnonKeyKeep.
  ///
  /// In en, this message translates to:
  /// **'Leave blank to keep the saved anon key'**
  String get setupAnonKeyKeep;

  /// No description provided for @setupStatusConnecting.
  ///
  /// In en, this message translates to:
  /// **'Connecting...'**
  String get setupStatusConnecting;

  /// No description provided for @setupStatusPairPc.
  ///
  /// In en, this message translates to:
  /// **'Discover PC'**
  String get setupStatusPairPc;

  /// No description provided for @setupStatusBoundCount.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 paired PC} other{{count} paired PCs}}'**
  String setupStatusBoundCount(int count);

  /// No description provided for @setupStatusPairHint.
  ///
  /// In en, this message translates to:
  /// **'After sign-in, PCs on the same account appear automatically'**
  String get setupStatusPairHint;

  /// No description provided for @setupStatusSelectControlledPc.
  ///
  /// In en, this message translates to:
  /// **'Select PC to control'**
  String get setupStatusSelectControlledPc;

  /// No description provided for @setupStatusCheckingDevice.
  ///
  /// In en, this message translates to:
  /// **'{name} · Checking...'**
  String setupStatusCheckingDevice(Object name);

  /// No description provided for @setupStatusDeviceOnline.
  ///
  /// In en, this message translates to:
  /// **'{name} · Online'**
  String setupStatusDeviceOnline(Object name);

  /// No description provided for @setupStatusDeviceOffline.
  ///
  /// In en, this message translates to:
  /// **'{name} · Offline'**
  String setupStatusDeviceOffline(Object name);

  /// No description provided for @setupStatusDesktopOfflineHelp.
  ///
  /// In en, this message translates to:
  /// **'Desktop is offline. Confirm it is connected to the same Server.'**
  String get setupStatusDesktopOfflineHelp;

  /// No description provided for @setupStatusWebSocketDisconnected.
  ///
  /// In en, this message translates to:
  /// **'WebSocket is disconnected. Sign in again or pull to refresh.'**
  String get setupStatusWebSocketDisconnected;

  /// No description provided for @setupProgressTitle.
  ///
  /// In en, this message translates to:
  /// **'Connection progress'**
  String get setupProgressTitle;

  /// No description provided for @setupConnectedReady.
  ///
  /// In en, this message translates to:
  /// **'Connected. Select a PC to continue.'**
  String get setupConnectedReady;

  /// No description provided for @setupOpenedDevice.
  ///
  /// In en, this message translates to:
  /// **'Opened {name}'**
  String setupOpenedDevice(Object name);

  /// No description provided for @setupBoundDevice.
  ///
  /// In en, this message translates to:
  /// **'Connected {name}'**
  String setupBoundDevice(Object name);

  /// No description provided for @setupSelectedDevice.
  ///
  /// In en, this message translates to:
  /// **'Selected {name}'**
  String setupSelectedDevice(Object name);

  /// No description provided for @setupSelectedDeviceOffline.
  ///
  /// In en, this message translates to:
  /// **'{name} was selected but is currently offline'**
  String setupSelectedDeviceOffline(Object name);

  /// No description provided for @setupDeviceOfflineServerHelp.
  ///
  /// In en, this message translates to:
  /// **'{name} is offline. Confirm Desktop is connected to Server.'**
  String setupDeviceOfflineServerHelp(Object name);

  /// No description provided for @setupBoundDeviceOffline.
  ///
  /// In en, this message translates to:
  /// **'{name} was connected but is currently offline'**
  String setupBoundDeviceOffline(Object name);

  /// No description provided for @setupScanNeedsLogin.
  ///
  /// In en, this message translates to:
  /// **'Server details applied. Sign in with the same account password as Desktop, then select a PC.'**
  String get setupScanNeedsLogin;

  /// No description provided for @setupScanServerConfigured.
  ///
  /// In en, this message translates to:
  /// **'Server configured. Select a PC to control.'**
  String get setupScanServerConfigured;

  /// No description provided for @setupLegacyQr.
  ///
  /// In en, this message translates to:
  /// **'QR is missing server details. Enter the Supabase URL and anon key manually, then sign in.'**
  String get setupLegacyQr;

  /// No description provided for @setupServerReachable.
  ///
  /// In en, this message translates to:
  /// **'Server is reachable'**
  String get setupServerReachable;

  /// No description provided for @setupServerUnreachable.
  ///
  /// In en, this message translates to:
  /// **'Cannot reach the server. Check the address and network.'**
  String get setupServerUnreachable;

  /// No description provided for @setupServerRequired.
  ///
  /// In en, this message translates to:
  /// **'Configure the server first'**
  String get setupServerRequired;

  /// No description provided for @setupLoginSuccess.
  ///
  /// In en, this message translates to:
  /// **'Signed in. Select a PC to control.'**
  String get setupLoginSuccess;

  /// No description provided for @setupReconnectAttempted.
  ///
  /// In en, this message translates to:
  /// **'Tried reconnecting WebSocket'**
  String get setupReconnectAttempted;

  /// No description provided for @setupBoundPcFallback.
  ///
  /// In en, this message translates to:
  /// **'Connected PC'**
  String get setupBoundPcFallback;

  /// No description provided for @composerWorkMode.
  ///
  /// In en, this message translates to:
  /// **'Work mode'**
  String get composerWorkMode;

  /// No description provided for @composerWorkModeSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Choose how this session runs'**
  String get composerWorkModeSubtitle;

  /// No description provided for @composerMode.
  ///
  /// In en, this message translates to:
  /// **'Mode'**
  String get composerMode;

  /// No description provided for @composerBashApproval.
  ///
  /// In en, this message translates to:
  /// **'Bash approval'**
  String get composerBashApproval;

  /// No description provided for @composerBashApprovalSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Control confirmation before commands run'**
  String get composerBashApprovalSubtitle;

  /// No description provided for @bashReviewAlways.
  ///
  /// In en, this message translates to:
  /// **'Request approval'**
  String get bashReviewAlways;

  /// No description provided for @bashReviewAlwaysDescription.
  ///
  /// In en, this message translates to:
  /// **'Always ask before editing files outside the workspace or accessing the internet'**
  String get bashReviewAlwaysDescription;

  /// No description provided for @bashReviewAuto.
  ///
  /// In en, this message translates to:
  /// **'Approve for me'**
  String get bashReviewAuto;

  /// No description provided for @bashReviewAutoDescription.
  ///
  /// In en, this message translates to:
  /// **'Relevant workspace file contents may be sent to the approval model. You decide if a risk is flagged or review fails.'**
  String get bashReviewAutoDescription;

  /// No description provided for @bashReviewAllowAll.
  ///
  /// In en, this message translates to:
  /// **'Full access'**
  String get bashReviewAllowAll;

  /// No description provided for @bashReviewAllowAllDescription.
  ///
  /// In en, this message translates to:
  /// **'Unrestricted access to the internet and any file on your computer'**
  String get bashReviewAllowAllDescription;

  /// No description provided for @bashReviewAllowAllConfirm.
  ///
  /// In en, this message translates to:
  /// **'Full access auto-allows internet and local-file actions without asking you each time. Continue?'**
  String get bashReviewAllowAllConfirm;

  /// No description provided for @composerSettings.
  ///
  /// In en, this message translates to:
  /// **'Composer settings'**
  String get composerSettings;

  /// No description provided for @composerUnsupportedImage.
  ///
  /// In en, this message translates to:
  /// **'Only JPEG, PNG, GIF, and WebP images are supported'**
  String get composerUnsupportedImage;

  /// No description provided for @composerImageTooLarge.
  ///
  /// In en, this message translates to:
  /// **'Images must be 20 MB or smaller'**
  String get composerImageTooLarge;

  /// No description provided for @composerFilePickFailed.
  ///
  /// In en, this message translates to:
  /// **'File selection or upload failed: {error}'**
  String composerFilePickFailed(String error);

  /// No description provided for @composerOrchestrationSelection.
  ///
  /// In en, this message translates to:
  /// **'Orchestration'**
  String get composerOrchestrationSelection;

  /// No description provided for @activityToolIncomplete.
  ///
  /// In en, this message translates to:
  /// **'Tool incomplete · {text}'**
  String activityToolIncomplete(Object text);

  /// No description provided for @activityReadFiles.
  ///
  /// In en, this message translates to:
  /// **'Read {count} files'**
  String activityReadFiles(Object count);

  /// No description provided for @activityWroteFiles.
  ///
  /// In en, this message translates to:
  /// **'Wrote {count} files'**
  String activityWroteFiles(Object count);

  /// No description provided for @activityEditedFiles.
  ///
  /// In en, this message translates to:
  /// **'Edited {count} files'**
  String activityEditedFiles(Object count);

  /// No description provided for @activitySearchedCode.
  ///
  /// In en, this message translates to:
  /// **'Searched code'**
  String get activitySearchedCode;

  /// No description provided for @activitySearchedCodeTimes.
  ///
  /// In en, this message translates to:
  /// **'Searched code {count} times'**
  String activitySearchedCodeTimes(Object count);

  /// No description provided for @activityRanCommands.
  ///
  /// In en, this message translates to:
  /// **'Ran {count} commands'**
  String activityRanCommands(Object count);

  /// No description provided for @activityCalledSubagents.
  ///
  /// In en, this message translates to:
  /// **'Called {count} subagents'**
  String activityCalledSubagents(Object count);

  /// No description provided for @activityRanTools.
  ///
  /// In en, this message translates to:
  /// **'Ran {count} tools'**
  String activityRanTools(Object count);

  /// No description provided for @activityDetailCreateTask.
  ///
  /// In en, this message translates to:
  /// **'Created task{suffix}'**
  String activityDetailCreateTask(Object suffix);

  /// No description provided for @activityDetailUpdateTask.
  ///
  /// In en, this message translates to:
  /// **'Updated task{suffix}'**
  String activityDetailUpdateTask(Object suffix);

  /// No description provided for @activityDetailWrite.
  ///
  /// In en, this message translates to:
  /// **'Wrote{suffix}'**
  String activityDetailWrite(Object suffix);

  /// No description provided for @activityDetailEdit.
  ///
  /// In en, this message translates to:
  /// **'Edited{suffix}'**
  String activityDetailEdit(Object suffix);

  /// No description provided for @activityDetailRead.
  ///
  /// In en, this message translates to:
  /// **'Read{suffix}'**
  String activityDetailRead(Object suffix);

  /// No description provided for @activityDetailSearch.
  ///
  /// In en, this message translates to:
  /// **'Searched{suffix}'**
  String activityDetailSearch(Object suffix);

  /// No description provided for @activityDetailWebSearch.
  ///
  /// In en, this message translates to:
  /// **'Web search{suffix}'**
  String activityDetailWebSearch(Object suffix);

  /// No description provided for @activityDetailAgent.
  ///
  /// In en, this message translates to:
  /// **'Called subagent{suffix}'**
  String activityDetailAgent(Object suffix);

  /// No description provided for @activityDetailTool.
  ///
  /// In en, this message translates to:
  /// **'Executed{suffix}'**
  String activityDetailTool(Object suffix);

  /// No description provided for @activityWebSearches.
  ///
  /// In en, this message translates to:
  /// **'Searched the web {count} times'**
  String activityWebSearches(Object count);

  /// No description provided for @activitySummaryWeb.
  ///
  /// In en, this message translates to:
  /// **'Used the web {count} times'**
  String activitySummaryWeb(Object count);

  /// No description provided for @activitySummaryCreatedTasks.
  ///
  /// In en, this message translates to:
  /// **'Created {count} tasks'**
  String activitySummaryCreatedTasks(Object count);

  /// No description provided for @activitySummaryUpdatedTasks.
  ///
  /// In en, this message translates to:
  /// **'Updated tasks {count} times'**
  String activitySummaryUpdatedTasks(Object count);

  /// No description provided for @activitySummarySkills.
  ///
  /// In en, this message translates to:
  /// **'Read {count} skills'**
  String activitySummarySkills(Object count);

  /// No description provided for @activitySummaryMcpTools.
  ///
  /// In en, this message translates to:
  /// **'Called {count} MCP tools'**
  String activitySummaryMcpTools(Object count);

  /// No description provided for @activitySummaryImages.
  ///
  /// In en, this message translates to:
  /// **'Processed {count} images'**
  String activitySummaryImages(Object count);

  /// No description provided for @activitySummaryBrowser.
  ///
  /// In en, this message translates to:
  /// **'Used the browser {count} times'**
  String activitySummaryBrowser(Object count);

  /// No description provided for @activitySummaryComputerUse.
  ///
  /// In en, this message translates to:
  /// **'Used computer use {count} times'**
  String activitySummaryComputerUse(Object count);

  /// No description provided for @activityRunningRead.
  ///
  /// In en, this message translates to:
  /// **'Reading{suffix}'**
  String activityRunningRead(Object suffix);

  /// No description provided for @activityRunningWrite.
  ///
  /// In en, this message translates to:
  /// **'Writing{suffix}'**
  String activityRunningWrite(Object suffix);

  /// No description provided for @activityRunningEdit.
  ///
  /// In en, this message translates to:
  /// **'Editing{suffix}'**
  String activityRunningEdit(Object suffix);

  /// No description provided for @activityRunningSearch.
  ///
  /// In en, this message translates to:
  /// **'Searching{suffix}'**
  String activityRunningSearch(Object suffix);

  /// No description provided for @activityRunningWebSearch.
  ///
  /// In en, this message translates to:
  /// **'Searching the web{suffix}'**
  String activityRunningWebSearch(Object suffix);

  /// No description provided for @activityRunningWebFetch.
  ///
  /// In en, this message translates to:
  /// **'Fetching{suffix}'**
  String activityRunningWebFetch(Object suffix);

  /// No description provided for @activityRunningCommand.
  ///
  /// In en, this message translates to:
  /// **'Running{suffix}'**
  String activityRunningCommand(Object suffix);

  /// No description provided for @activityRunningAgent.
  ///
  /// In en, this message translates to:
  /// **'Calling subagent{suffix}'**
  String activityRunningAgent(Object suffix);

  /// No description provided for @activityRunningTool.
  ///
  /// In en, this message translates to:
  /// **'Executing{suffix}'**
  String activityRunningTool(Object suffix);

  /// No description provided for @activityRunningSkill.
  ///
  /// In en, this message translates to:
  /// **'Reading skill{suffix}'**
  String activityRunningSkill(Object suffix);

  /// No description provided for @activityRunningMcp.
  ///
  /// In en, this message translates to:
  /// **'Calling MCP{suffix}'**
  String activityRunningMcp(Object suffix);

  /// No description provided for @activityRunningMcpSearch.
  ///
  /// In en, this message translates to:
  /// **'Searching MCP tools'**
  String get activityRunningMcpSearch;

  /// No description provided for @activityRunningImageCreate.
  ///
  /// In en, this message translates to:
  /// **'Generating image'**
  String get activityRunningImageCreate;

  /// No description provided for @activityRunningComputerUse.
  ///
  /// In en, this message translates to:
  /// **'Controlling computer'**
  String get activityRunningComputerUse;

  /// No description provided for @activityRunningBrowserOpen.
  ///
  /// In en, this message translates to:
  /// **'Opening{suffix}'**
  String activityRunningBrowserOpen(Object suffix);

  /// No description provided for @activityRunningTaskCreate.
  ///
  /// In en, this message translates to:
  /// **'Creating task{suffix}'**
  String activityRunningTaskCreate(Object suffix);

  /// No description provided for @activityRunningTaskUpdate.
  ///
  /// In en, this message translates to:
  /// **'Updating task{suffix}'**
  String activityRunningTaskUpdate(Object suffix);

  /// No description provided for @activityDoneRead.
  ///
  /// In en, this message translates to:
  /// **'Read{suffix}'**
  String activityDoneRead(Object suffix);

  /// No description provided for @activityDoneReadFallback.
  ///
  /// In en, this message translates to:
  /// **'Read a file'**
  String get activityDoneReadFallback;

  /// No description provided for @activityDoneWrite.
  ///
  /// In en, this message translates to:
  /// **'Wrote{suffix}'**
  String activityDoneWrite(Object suffix);

  /// No description provided for @activityDoneWriteFallback.
  ///
  /// In en, this message translates to:
  /// **'Wrote a file'**
  String get activityDoneWriteFallback;

  /// No description provided for @activityDoneEdit.
  ///
  /// In en, this message translates to:
  /// **'Edited{suffix}'**
  String activityDoneEdit(Object suffix);

  /// No description provided for @activityDoneEditFallback.
  ///
  /// In en, this message translates to:
  /// **'Edited a file'**
  String get activityDoneEditFallback;

  /// No description provided for @activityDoneSearch.
  ///
  /// In en, this message translates to:
  /// **'Searched{suffix}'**
  String activityDoneSearch(Object suffix);

  /// No description provided for @activityDoneSearchFallback.
  ///
  /// In en, this message translates to:
  /// **'Searched code'**
  String get activityDoneSearchFallback;

  /// No description provided for @activityDoneWebSearch.
  ///
  /// In en, this message translates to:
  /// **'Searched the web{suffix}'**
  String activityDoneWebSearch(Object suffix);

  /// No description provided for @activityDoneWebSearchFallback.
  ///
  /// In en, this message translates to:
  /// **'Searched the web'**
  String get activityDoneWebSearchFallback;

  /// No description provided for @activityDoneWebFetch.
  ///
  /// In en, this message translates to:
  /// **'Fetched{suffix}'**
  String activityDoneWebFetch(Object suffix);

  /// No description provided for @activityDoneWebFetchFallback.
  ///
  /// In en, this message translates to:
  /// **'Fetched a page'**
  String get activityDoneWebFetchFallback;

  /// No description provided for @activityDoneCommand.
  ///
  /// In en, this message translates to:
  /// **'Ran{suffix}'**
  String activityDoneCommand(Object suffix);

  /// No description provided for @activityDoneCommandFallback.
  ///
  /// In en, this message translates to:
  /// **'Ran a command'**
  String get activityDoneCommandFallback;

  /// No description provided for @activityDoneAgent.
  ///
  /// In en, this message translates to:
  /// **'Called subagent{suffix}'**
  String activityDoneAgent(Object suffix);

  /// No description provided for @activityDoneAgentFallback.
  ///
  /// In en, this message translates to:
  /// **'Called a subagent'**
  String get activityDoneAgentFallback;

  /// No description provided for @activityDoneTaskCreate.
  ///
  /// In en, this message translates to:
  /// **'Created task{suffix}'**
  String activityDoneTaskCreate(Object suffix);

  /// No description provided for @activityDoneTaskCreateFallback.
  ///
  /// In en, this message translates to:
  /// **'Created a task'**
  String get activityDoneTaskCreateFallback;

  /// No description provided for @activityDoneTaskUpdate.
  ///
  /// In en, this message translates to:
  /// **'Updated task{suffix}'**
  String activityDoneTaskUpdate(Object suffix);

  /// No description provided for @activityDoneTaskUpdateFallback.
  ///
  /// In en, this message translates to:
  /// **'Updated a task'**
  String get activityDoneTaskUpdateFallback;

  /// No description provided for @activityDoneSkill.
  ///
  /// In en, this message translates to:
  /// **'Read skill{suffix}'**
  String activityDoneSkill(Object suffix);

  /// No description provided for @activityDoneSkillFallback.
  ///
  /// In en, this message translates to:
  /// **'Read a skill'**
  String get activityDoneSkillFallback;

  /// No description provided for @activityDoneMcp.
  ///
  /// In en, this message translates to:
  /// **'Called MCP{suffix}'**
  String activityDoneMcp(Object suffix);

  /// No description provided for @activityDoneMcpFallback.
  ///
  /// In en, this message translates to:
  /// **'Called an MCP tool'**
  String get activityDoneMcpFallback;

  /// No description provided for @activityDoneMcpSearch.
  ///
  /// In en, this message translates to:
  /// **'Searched MCP tools'**
  String get activityDoneMcpSearch;

  /// No description provided for @activityDoneTool.
  ///
  /// In en, this message translates to:
  /// **'Executed{suffix}'**
  String activityDoneTool(Object suffix);

  /// No description provided for @activityDoneToolFallback.
  ///
  /// In en, this message translates to:
  /// **'Executed a tool'**
  String get activityDoneToolFallback;

  /// No description provided for @activityDoneImageCreate.
  ///
  /// In en, this message translates to:
  /// **'Generated an image'**
  String get activityDoneImageCreate;

  /// No description provided for @activityDoneComputerUse.
  ///
  /// In en, this message translates to:
  /// **'Controlled the computer'**
  String get activityDoneComputerUse;

  /// No description provided for @activityDoneBrowserOpen.
  ///
  /// In en, this message translates to:
  /// **'Opened{suffix}'**
  String activityDoneBrowserOpen(Object suffix);

  /// No description provided for @activityNamedFinalizePlan.
  ///
  /// In en, this message translates to:
  /// **'Submit plan'**
  String get activityNamedFinalizePlan;

  /// No description provided for @activityNamedCreateImage.
  ///
  /// In en, this message translates to:
  /// **'Generate image'**
  String get activityNamedCreateImage;

  /// No description provided for @activityNamedComputerUse.
  ///
  /// In en, this message translates to:
  /// **'Computer use'**
  String get activityNamedComputerUse;

  /// No description provided for @activityNamedViewImage.
  ///
  /// In en, this message translates to:
  /// **'View image'**
  String get activityNamedViewImage;

  /// No description provided for @activityNamedDisplayImage.
  ///
  /// In en, this message translates to:
  /// **'Display image'**
  String get activityNamedDisplayImage;

  /// No description provided for @activityNamedPublishHtml.
  ///
  /// In en, this message translates to:
  /// **'Publish HTML page'**
  String get activityNamedPublishHtml;

  /// No description provided for @activityNamedAgentBrowserOpen.
  ///
  /// In en, this message translates to:
  /// **'Open page'**
  String get activityNamedAgentBrowserOpen;

  /// No description provided for @activityNamedAgentBrowserSnapshot.
  ///
  /// In en, this message translates to:
  /// **'Snapshot'**
  String get activityNamedAgentBrowserSnapshot;

  /// No description provided for @activityNamedAgentBrowserClick.
  ///
  /// In en, this message translates to:
  /// **'Browser click'**
  String get activityNamedAgentBrowserClick;

  /// No description provided for @activityNamedAgentBrowserFill.
  ///
  /// In en, this message translates to:
  /// **'Fill form'**
  String get activityNamedAgentBrowserFill;

  /// No description provided for @activityNamedAgentBrowserScreenshot.
  ///
  /// In en, this message translates to:
  /// **'Screenshot'**
  String get activityNamedAgentBrowserScreenshot;

  /// No description provided for @activityNamedAgentBrowserGetUrl.
  ///
  /// In en, this message translates to:
  /// **'Read URL'**
  String get activityNamedAgentBrowserGetUrl;

  /// No description provided for @activityNamedAgentBrowserTabList.
  ///
  /// In en, this message translates to:
  /// **'List tabs'**
  String get activityNamedAgentBrowserTabList;

  /// No description provided for @activityNamedAgentBrowserTabNew.
  ///
  /// In en, this message translates to:
  /// **'New tab'**
  String get activityNamedAgentBrowserTabNew;

  /// No description provided for @activityNamedAgentBrowserTabSwitch.
  ///
  /// In en, this message translates to:
  /// **'Switch tab'**
  String get activityNamedAgentBrowserTabSwitch;

  /// No description provided for @activityNamedBrowser.
  ///
  /// In en, this message translates to:
  /// **'Browser action'**
  String get activityNamedBrowser;

  /// No description provided for @activityNamedWebSearch.
  ///
  /// In en, this message translates to:
  /// **'Web search'**
  String get activityNamedWebSearch;

  /// No description provided for @activityNamedWebFetch.
  ///
  /// In en, this message translates to:
  /// **'Fetch page'**
  String get activityNamedWebFetch;

  /// No description provided for @activityCreatingTask.
  ///
  /// In en, this message translates to:
  /// **'Creating task'**
  String get activityCreatingTask;

  /// No description provided for @activityCreatedTask.
  ///
  /// In en, this message translates to:
  /// **'Created task'**
  String get activityCreatedTask;

  /// No description provided for @activityUpdatingTask.
  ///
  /// In en, this message translates to:
  /// **'Updating task'**
  String get activityUpdatingTask;

  /// No description provided for @activityUpdatedTask.
  ///
  /// In en, this message translates to:
  /// **'Updated task'**
  String get activityUpdatedTask;

  /// No description provided for @activityWriting.
  ///
  /// In en, this message translates to:
  /// **'Writing'**
  String get activityWriting;

  /// No description provided for @activityWritingFileTarget.
  ///
  /// In en, this message translates to:
  /// **'Writing {target}'**
  String activityWritingFileTarget(Object target);

  /// No description provided for @activityWritingFile.
  ///
  /// In en, this message translates to:
  /// **'Preparing to write a file'**
  String get activityWritingFile;

  /// No description provided for @activityWritingReadTarget.
  ///
  /// In en, this message translates to:
  /// **'Reading {target}'**
  String activityWritingReadTarget(Object target);

  /// No description provided for @activityWritingRead.
  ///
  /// In en, this message translates to:
  /// **'Preparing to read a file'**
  String get activityWritingRead;

  /// No description provided for @activityWritingCommandTarget.
  ///
  /// In en, this message translates to:
  /// **'Running {target}'**
  String activityWritingCommandTarget(Object target);

  /// No description provided for @activityWritingCommand.
  ///
  /// In en, this message translates to:
  /// **'Preparing to write a command'**
  String get activityWritingCommand;

  /// No description provided for @activityWritingTool.
  ///
  /// In en, this message translates to:
  /// **'Calling {tool}'**
  String activityWritingTool(Object tool);

  /// No description provided for @activityWritingUnknown.
  ///
  /// In en, this message translates to:
  /// **'Preparing a tool call'**
  String get activityWritingUnknown;

  /// No description provided for @activityWrote.
  ///
  /// In en, this message translates to:
  /// **'Wrote'**
  String get activityWrote;

  /// No description provided for @activityEditing.
  ///
  /// In en, this message translates to:
  /// **'Editing'**
  String get activityEditing;

  /// No description provided for @activityEdited.
  ///
  /// In en, this message translates to:
  /// **'Edited'**
  String get activityEdited;

  /// No description provided for @activityEditedFile.
  ///
  /// In en, this message translates to:
  /// **'Edited a file'**
  String get activityEditedFile;

  /// No description provided for @activityReading.
  ///
  /// In en, this message translates to:
  /// **'Reading'**
  String get activityReading;

  /// No description provided for @activityRead.
  ///
  /// In en, this message translates to:
  /// **'Read'**
  String get activityRead;

  /// No description provided for @activitySearching.
  ///
  /// In en, this message translates to:
  /// **'Searching'**
  String get activitySearching;

  /// No description provided for @activitySearched.
  ///
  /// In en, this message translates to:
  /// **'Searched'**
  String get activitySearched;

  /// No description provided for @activityRunning.
  ///
  /// In en, this message translates to:
  /// **'Running'**
  String get activityRunning;

  /// No description provided for @activityRan.
  ///
  /// In en, this message translates to:
  /// **'Ran'**
  String get activityRan;

  /// No description provided for @activityRanCommand.
  ///
  /// In en, this message translates to:
  /// **'Ran a command'**
  String get activityRanCommand;

  /// No description provided for @activityViewImages.
  ///
  /// In en, this message translates to:
  /// **'View {count} images'**
  String activityViewImages(Object count);

  /// No description provided for @activityImageViewViewing.
  ///
  /// In en, this message translates to:
  /// **'Viewing 1 image'**
  String get activityImageViewViewing;

  /// No description provided for @activityImageViewViewed.
  ///
  /// In en, this message translates to:
  /// **'Viewed 1 image'**
  String get activityImageViewViewed;

  /// No description provided for @activityImageDisplayViewing.
  ///
  /// In en, this message translates to:
  /// **'Showing media to you'**
  String get activityImageDisplayViewing;

  /// No description provided for @activityImageDisplayViewed.
  ///
  /// In en, this message translates to:
  /// **'Shared media with you'**
  String get activityImageDisplayViewed;

  /// No description provided for @activityImageDisplayErrorReadFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed to load the displayed media.'**
  String get activityImageDisplayErrorReadFailed;

  /// No description provided for @activityImageDisplayTapToRetry.
  ///
  /// In en, this message translates to:
  /// **'Tap to retry'**
  String get activityImageDisplayTapToRetry;

  /// No description provided for @activityImageDisplayLoadingPercent.
  ///
  /// In en, this message translates to:
  /// **'{percent}%'**
  String activityImageDisplayLoadingPercent(int percent);

  /// No description provided for @taskImageDisplayHistory.
  ///
  /// In en, this message translates to:
  /// **'Displayed media'**
  String get taskImageDisplayHistory;

  /// No description provided for @taskImageGenerationHistory.
  ///
  /// In en, this message translates to:
  /// **'Drawing tasks'**
  String get taskImageGenerationHistory;

  /// No description provided for @taskHtmlHostHistory.
  ///
  /// In en, this message translates to:
  /// **'HTML pages'**
  String get taskHtmlHostHistory;

  /// No description provided for @taskImageGenerationEmpty.
  ///
  /// In en, this message translates to:
  /// **'No drawing tasks yet'**
  String get taskImageGenerationEmpty;

  /// No description provided for @taskHtmlHostEmpty.
  ///
  /// In en, this message translates to:
  /// **'No HTML pages yet'**
  String get taskHtmlHostEmpty;

  /// No description provided for @taskHtmlHostOpenFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not open the page'**
  String get taskHtmlHostOpenFailed;

  /// No description provided for @taskImageGenerationStatusRunning.
  ///
  /// In en, this message translates to:
  /// **'In progress'**
  String get taskImageGenerationStatusRunning;

  /// No description provided for @taskImageGenerationStatusCompleted.
  ///
  /// In en, this message translates to:
  /// **'Completed'**
  String get taskImageGenerationStatusCompleted;

  /// No description provided for @taskImageGenerationStatusFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get taskImageGenerationStatusFailed;

  /// No description provided for @taskHtmlHostStatusCompleted.
  ///
  /// In en, this message translates to:
  /// **'Completed'**
  String get taskHtmlHostStatusCompleted;

  /// No description provided for @taskHtmlHostStatusFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get taskHtmlHostStatusFailed;

  /// No description provided for @activityHtmlHostPublishing.
  ///
  /// In en, this message translates to:
  /// **'Publishing HTML page'**
  String get activityHtmlHostPublishing;

  /// No description provided for @activityHtmlHostPublished.
  ///
  /// In en, this message translates to:
  /// **'Published HTML page'**
  String get activityHtmlHostPublished;

  /// No description provided for @activityImageViewLoading.
  ///
  /// In en, this message translates to:
  /// **'Reading local image…'**
  String get activityImageViewLoading;

  /// No description provided for @activityImageViewLocalPath.
  ///
  /// In en, this message translates to:
  /// **'Local path'**
  String get activityImageViewLocalPath;

  /// No description provided for @activityImageViewPreviewAlt.
  ///
  /// In en, this message translates to:
  /// **'Viewed image: {name}'**
  String activityImageViewPreviewAlt(String name);

  /// No description provided for @activityImageViewOpen.
  ///
  /// In en, this message translates to:
  /// **'Enlarge {name}'**
  String activityImageViewOpen(String name);

  /// No description provided for @activityImageViewErrorInvalidPath.
  ///
  /// In en, this message translates to:
  /// **'The image path is not a valid absolute path.'**
  String get activityImageViewErrorInvalidPath;

  /// No description provided for @activityImageViewErrorNotFound.
  ///
  /// In en, this message translates to:
  /// **'The file does not exist, or the path belongs to a remote execution environment that Desktop cannot read directly.'**
  String get activityImageViewErrorNotFound;

  /// No description provided for @activityImageViewErrorSymbolicLink.
  ///
  /// In en, this message translates to:
  /// **'Image previews do not follow symbolic links because the target would be ambiguous.'**
  String get activityImageViewErrorSymbolicLink;

  /// No description provided for @activityImageViewErrorNotFile.
  ///
  /// In en, this message translates to:
  /// **'The path does not point to a regular file.'**
  String get activityImageViewErrorNotFile;

  /// No description provided for @activityImageViewErrorTooLarge.
  ///
  /// In en, this message translates to:
  /// **'The image exceeds the 20 MB Feed preview limit.'**
  String get activityImageViewErrorTooLarge;

  /// No description provided for @activityImageViewErrorUnsupportedType.
  ///
  /// In en, this message translates to:
  /// **'The file content is not a supported PNG, JPEG, GIF, or WebP image.'**
  String get activityImageViewErrorUnsupportedType;

  /// No description provided for @activityImageViewErrorBridgeUnavailable.
  ///
  /// In en, this message translates to:
  /// **'The Desktop image reader is unavailable.'**
  String get activityImageViewErrorBridgeUnavailable;

  /// No description provided for @activityImageViewErrorReadFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed to read the image.'**
  String get activityImageViewErrorReadFailed;

  /// No description provided for @activityCallingSubagent.
  ///
  /// In en, this message translates to:
  /// **'Calling subagent'**
  String get activityCallingSubagent;

  /// No description provided for @activityCalledSubagent.
  ///
  /// In en, this message translates to:
  /// **'Called subagent'**
  String get activityCalledSubagent;

  /// No description provided for @activityExecuting.
  ///
  /// In en, this message translates to:
  /// **'Executing'**
  String get activityExecuting;

  /// No description provided for @activityExecuted.
  ///
  /// In en, this message translates to:
  /// **'Executed'**
  String get activityExecuted;

  /// No description provided for @activityListPair.
  ///
  /// In en, this message translates to:
  /// **'{first} and {second}'**
  String activityListPair(Object first, Object second);

  /// No description provided for @activityListEnd.
  ///
  /// In en, this message translates to:
  /// **'{head}, and {last}'**
  String activityListEnd(Object head, Object last);

  /// No description provided for @activityJoinSeparator.
  ///
  /// In en, this message translates to:
  /// **', '**
  String get activityJoinSeparator;

  /// No description provided for @activityProcessing.
  ///
  /// In en, this message translates to:
  /// **'Processing'**
  String get activityProcessing;

  /// No description provided for @activityProcessed.
  ///
  /// In en, this message translates to:
  /// **'Processed'**
  String get activityProcessed;

  /// No description provided for @activityStoppedByYou.
  ///
  /// In en, this message translates to:
  /// **'You stopped it'**
  String get activityStoppedByYou;

  /// No description provided for @activityStoppedByYouAfter.
  ///
  /// In en, this message translates to:
  /// **'You stopped it after {duration}'**
  String activityStoppedByYouAfter(String duration);

  /// No description provided for @activityStoppedUnexpectedly.
  ///
  /// In en, this message translates to:
  /// **'Run stopped'**
  String get activityStoppedUnexpectedly;

  /// No description provided for @activityStoppedUnexpectedlyAfter.
  ///
  /// In en, this message translates to:
  /// **'Run stopped after {duration}'**
  String activityStoppedUnexpectedlyAfter(String duration);

  /// No description provided for @activityExecutionProcess.
  ///
  /// In en, this message translates to:
  /// **'Execution process'**
  String get activityExecutionProcess;

  /// No description provided for @activityExecutionResult.
  ///
  /// In en, this message translates to:
  /// **'Execution result'**
  String get activityExecutionResult;

  /// No description provided for @activityFinalOutput.
  ///
  /// In en, this message translates to:
  /// **'Final output'**
  String get activityFinalOutput;

  /// No description provided for @activityExpandFull.
  ///
  /// In en, this message translates to:
  /// **'Show all'**
  String get activityExpandFull;

  /// No description provided for @activityCopyMessage.
  ///
  /// In en, this message translates to:
  /// **'Copy message'**
  String get activityCopyMessage;

  /// No description provided for @activitySpeakMessage.
  ///
  /// In en, this message translates to:
  /// **'Read aloud'**
  String get activitySpeakMessage;

  /// No description provided for @activityStopSpeaking.
  ///
  /// In en, this message translates to:
  /// **'Stop reading'**
  String get activityStopSpeaking;

  /// No description provided for @ttsUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Text-to-speech is unavailable on this device'**
  String get ttsUnavailable;

  /// No description provided for @activityMessageCopied.
  ///
  /// In en, this message translates to:
  /// **'Message copied'**
  String get activityMessageCopied;

  /// No description provided for @activityClarificationAnswer.
  ///
  /// In en, this message translates to:
  /// **'Question responses'**
  String get activityClarificationAnswer;

  /// No description provided for @activityApprovalRejected.
  ///
  /// In en, this message translates to:
  /// **'{tool} approval rejected'**
  String activityApprovalRejected(String tool);

  /// No description provided for @activityApprovalFeedback.
  ///
  /// In en, this message translates to:
  /// **'Your feedback'**
  String get activityApprovalFeedback;

  /// No description provided for @activityNoneSelected.
  ///
  /// In en, this message translates to:
  /// **'(Not selected)'**
  String get activityNoneSelected;

  /// No description provided for @activityContinue.
  ///
  /// In en, this message translates to:
  /// **'Continue'**
  String get activityContinue;

  /// No description provided for @activityThinking.
  ///
  /// In en, this message translates to:
  /// **'Thinking'**
  String get activityThinking;

  /// No description provided for @activityDeepThinkingDone.
  ///
  /// In en, this message translates to:
  /// **'Thought'**
  String get activityDeepThinkingDone;

  /// No description provided for @activityRunFailed.
  ///
  /// In en, this message translates to:
  /// **'Run failed{suffix}'**
  String activityRunFailed(Object suffix);

  /// No description provided for @activityRunningSuffix.
  ///
  /// In en, this message translates to:
  /// **'Running{suffix}'**
  String activityRunningSuffix(Object suffix);

  /// No description provided for @activityRanSuffix.
  ///
  /// In en, this message translates to:
  /// **'Ran{suffix}'**
  String activityRanSuffix(Object suffix);

  /// No description provided for @activityFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get activityFailed;

  /// No description provided for @activitySubagentTask.
  ///
  /// In en, this message translates to:
  /// **'{title} subagent task'**
  String activitySubagentTask(Object title);

  /// No description provided for @activityTaskGoal.
  ///
  /// In en, this message translates to:
  /// **'Task goal'**
  String get activityTaskGoal;

  /// No description provided for @activityWaitingMission.
  ///
  /// In en, this message translates to:
  /// **'Waiting for task instructions...'**
  String get activityWaitingMission;

  /// No description provided for @activityWaitingEvents.
  ///
  /// In en, this message translates to:
  /// **'Waiting for execution events...'**
  String get activityWaitingEvents;

  /// No description provided for @activityWorking.
  ///
  /// In en, this message translates to:
  /// **'Working'**
  String get activityWorking;

  /// No description provided for @activityCompressingContext.
  ///
  /// In en, this message translates to:
  /// **'Compressing context automatically'**
  String get activityCompressingContext;

  /// No description provided for @activityContextCompressed.
  ///
  /// In en, this message translates to:
  /// **'Context compressed automatically'**
  String get activityContextCompressed;

  /// No description provided for @activityContextCompressionFailed.
  ///
  /// In en, this message translates to:
  /// **'Context compression failed'**
  String get activityContextCompressionFailed;

  /// No description provided for @activityContextCompressionPaused.
  ///
  /// In en, this message translates to:
  /// **'Automatic context compression paused'**
  String get activityContextCompressionPaused;

  /// No description provided for @activityWebSearch.
  ///
  /// In en, this message translates to:
  /// **'Web search'**
  String get activityWebSearch;

  /// No description provided for @activityWebSearchFetch.
  ///
  /// In en, this message translates to:
  /// **'Fetch page'**
  String get activityWebSearchFetch;

  /// No description provided for @activityWebSearchSearching.
  ///
  /// In en, this message translates to:
  /// **'Searching…'**
  String get activityWebSearchSearching;

  /// No description provided for @activityWebSearchFetching.
  ///
  /// In en, this message translates to:
  /// **'Fetching…'**
  String get activityWebSearchFetching;

  /// No description provided for @activityWebSearchFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get activityWebSearchFailed;

  /// No description provided for @activityWebSearchCompleted.
  ///
  /// In en, this message translates to:
  /// **'Completed'**
  String get activityWebSearchCompleted;

  /// No description provided for @activityWebSearchQuery.
  ///
  /// In en, this message translates to:
  /// **'Query'**
  String get activityWebSearchQuery;

  /// No description provided for @activityWebSearchStatus.
  ///
  /// In en, this message translates to:
  /// **'Status'**
  String get activityWebSearchStatus;

  /// No description provided for @activityWebSearchAction.
  ///
  /// In en, this message translates to:
  /// **'Action'**
  String get activityWebSearchAction;

  /// No description provided for @activityWebSearchPattern.
  ///
  /// In en, this message translates to:
  /// **'Pattern'**
  String get activityWebSearchPattern;

  /// No description provided for @activityWebSearchQueries.
  ///
  /// In en, this message translates to:
  /// **'Queries'**
  String get activityWebSearchQueries;

  /// No description provided for @activityWebSearchDuration.
  ///
  /// In en, this message translates to:
  /// **'Duration'**
  String get activityWebSearchDuration;

  /// No description provided for @activityWebSearchOpenPage.
  ///
  /// In en, this message translates to:
  /// **'Open page'**
  String get activityWebSearchOpenPage;

  /// No description provided for @activityWebSearchFindInPage.
  ///
  /// In en, this message translates to:
  /// **'Find in page'**
  String get activityWebSearchFindInPage;

  /// No description provided for @activityPromptCacheDrop.
  ///
  /// In en, this message translates to:
  /// **'Prompt cache hit rate dropped significantly'**
  String get activityPromptCacheDrop;

  /// No description provided for @activityPreparingRetry.
  ///
  /// In en, this message translates to:
  /// **'Preparing to retry'**
  String get activityPreparingRetry;

  /// No description provided for @activityRunDiagnostics.
  ///
  /// In en, this message translates to:
  /// **'Run diagnostics'**
  String get activityRunDiagnostics;

  /// No description provided for @activityAllowOutsideWorkspace.
  ///
  /// In en, this message translates to:
  /// **'Allow {tool} outside the workspace?'**
  String activityAllowOutsideWorkspace(Object tool);

  /// No description provided for @activityToolPermissionRequired.
  ///
  /// In en, this message translates to:
  /// **'Tool permission required'**
  String get activityToolPermissionRequired;

  /// No description provided for @activityReadSkill.
  ///
  /// In en, this message translates to:
  /// **'Read skill'**
  String get activityReadSkill;

  /// No description provided for @activityStartSubagent.
  ///
  /// In en, this message translates to:
  /// **'Start subagent'**
  String get activityStartSubagent;

  /// No description provided for @activityConnectionFailed.
  ///
  /// In en, this message translates to:
  /// **'Connection failed'**
  String get activityConnectionFailed;

  /// No description provided for @activityConnectionFailedHttp.
  ///
  /// In en, this message translates to:
  /// **'Connection failed · HTTP {status}'**
  String activityConnectionFailedHttp(Object status);

  /// No description provided for @activityReconnectAttempt.
  ///
  /// In en, this message translates to:
  /// **'Reconnect {attempt}/{max}'**
  String activityReconnectAttempt(Object attempt, Object max);

  /// No description provided for @roleVision.
  ///
  /// In en, this message translates to:
  /// **'Vision'**
  String get roleVision;

  /// No description provided for @roleExplore.
  ///
  /// In en, this message translates to:
  /// **'Explore'**
  String get roleExplore;

  /// No description provided for @roleArchitect.
  ///
  /// In en, this message translates to:
  /// **'Architect'**
  String get roleArchitect;

  /// No description provided for @roleCoder.
  ///
  /// In en, this message translates to:
  /// **'Coder'**
  String get roleCoder;

  /// No description provided for @roleReviewer.
  ///
  /// In en, this message translates to:
  /// **'Reviewer'**
  String get roleReviewer;

  /// No description provided for @roleTester.
  ///
  /// In en, this message translates to:
  /// **'Tester'**
  String get roleTester;

  /// No description provided for @toolRead.
  ///
  /// In en, this message translates to:
  /// **'Read'**
  String get toolRead;

  /// No description provided for @toolWrite.
  ///
  /// In en, this message translates to:
  /// **'Write'**
  String get toolWrite;

  /// No description provided for @toolEdit.
  ///
  /// In en, this message translates to:
  /// **'Edit'**
  String get toolEdit;

  /// No description provided for @toolSearch.
  ///
  /// In en, this message translates to:
  /// **'Search'**
  String get toolSearch;

  /// No description provided for @toolFind.
  ///
  /// In en, this message translates to:
  /// **'Find'**
  String get toolFind;

  /// No description provided for @toolRunCommand.
  ///
  /// In en, this message translates to:
  /// **'Run command'**
  String get toolRunCommand;

  /// No description provided for @toolCall.
  ///
  /// In en, this message translates to:
  /// **'Call'**
  String get toolCall;

  /// No description provided for @toolUpdateTasks.
  ///
  /// In en, this message translates to:
  /// **'Update tasks'**
  String get toolUpdateTasks;

  /// No description provided for @toolCreateTask.
  ///
  /// In en, this message translates to:
  /// **'Create task'**
  String get toolCreateTask;

  /// No description provided for @toolListTasks.
  ///
  /// In en, this message translates to:
  /// **'List tasks'**
  String get toolListTasks;

  /// No description provided for @toolReadTaskOutput.
  ///
  /// In en, this message translates to:
  /// **'Read task output'**
  String get toolReadTaskOutput;

  /// No description provided for @toolClarify.
  ///
  /// In en, this message translates to:
  /// **'Clarify'**
  String get toolClarify;

  /// No description provided for @toolWebSearch.
  ///
  /// In en, this message translates to:
  /// **'Search the web'**
  String get toolWebSearch;

  /// No description provided for @toolWebFetch.
  ///
  /// In en, this message translates to:
  /// **'Fetch web page'**
  String get toolWebFetch;

  /// No description provided for @threadTasks.
  ///
  /// In en, this message translates to:
  /// **'Task progress'**
  String get threadTasks;

  /// No description provided for @threadAutoRead.
  ///
  /// In en, this message translates to:
  /// **'Auto read-aloud'**
  String get threadAutoRead;

  /// No description provided for @threadPlan.
  ///
  /// In en, this message translates to:
  /// **'Plan'**
  String get threadPlan;

  /// No description provided for @threadPlanEmpty.
  ///
  /// In en, this message translates to:
  /// **'No plan is available'**
  String get threadPlanEmpty;

  /// No description provided for @threadCodeReview.
  ///
  /// In en, this message translates to:
  /// **'Code review'**
  String get threadCodeReview;

  /// No description provided for @threadCommitPush.
  ///
  /// In en, this message translates to:
  /// **'Commit and push'**
  String get threadCommitPush;

  /// No description provided for @threadStartFirstForTasks.
  ///
  /// In en, this message translates to:
  /// **'Start the session before viewing task progress'**
  String get threadStartFirstForTasks;

  /// No description provided for @threadSelectOrchestrationFirst.
  ///
  /// In en, this message translates to:
  /// **'Select an orchestration in Composer settings first'**
  String get threadSelectOrchestrationFirst;

  /// No description provided for @threadLoadingCommit.
  ///
  /// In en, this message translates to:
  /// **'Loading commit information...'**
  String get threadLoadingCommit;

  /// No description provided for @threadCommittedPushed.
  ///
  /// In en, this message translates to:
  /// **'Committed and pushed to remote'**
  String get threadCommittedPushed;

  /// No description provided for @threadPushed.
  ///
  /// In en, this message translates to:
  /// **'Pushed to remote'**
  String get threadPushed;

  /// No description provided for @threadCommitted.
  ///
  /// In en, this message translates to:
  /// **'Committed'**
  String get threadCommitted;

  /// No description provided for @threadPullBehind.
  ///
  /// In en, this message translates to:
  /// **'Pull ({count} behind)'**
  String threadPullBehind(Object count);

  /// No description provided for @threadFetch.
  ///
  /// In en, this message translates to:
  /// **'Fetch'**
  String get threadFetch;

  /// No description provided for @threadPulling.
  ///
  /// In en, this message translates to:
  /// **'Pulling...'**
  String get threadPulling;

  /// No description provided for @threadPullConflictDesktop.
  ///
  /// In en, this message translates to:
  /// **'Pull conflict. Resolve it on Desktop.'**
  String get threadPullConflictDesktop;

  /// No description provided for @threadPullConflictFiles.
  ///
  /// In en, this message translates to:
  /// **'Pull conflicts: {files}'**
  String threadPullConflictFiles(Object files);

  /// No description provided for @threadPullSuccess.
  ///
  /// In en, this message translates to:
  /// **'Pulled successfully'**
  String get threadPullSuccess;

  /// No description provided for @threadAlreadySynced.
  ///
  /// In en, this message translates to:
  /// **'The current branch is up to date'**
  String get threadAlreadySynced;

  /// No description provided for @threadFetching.
  ///
  /// In en, this message translates to:
  /// **'Fetching...'**
  String get threadFetching;

  /// No description provided for @threadFetchComplete.
  ///
  /// In en, this message translates to:
  /// **'Fetch complete'**
  String get threadFetchComplete;

  /// No description provided for @threadTaskListEmpty.
  ///
  /// In en, this message translates to:
  /// **'No task list'**
  String get threadTaskListEmpty;

  /// No description provided for @threadTaskInProgress.
  ///
  /// In en, this message translates to:
  /// **'In progress'**
  String get threadTaskInProgress;

  /// No description provided for @threadTaskCompleted.
  ///
  /// In en, this message translates to:
  /// **'Completed'**
  String get threadTaskCompleted;

  /// No description provided for @threadTaskBlocked.
  ///
  /// In en, this message translates to:
  /// **'Blocked'**
  String get threadTaskBlocked;

  /// No description provided for @threadTaskStopped.
  ///
  /// In en, this message translates to:
  /// **'Stopped'**
  String get threadTaskStopped;

  /// No description provided for @threadTaskPending.
  ///
  /// In en, this message translates to:
  /// **'Pending'**
  String get threadTaskPending;

  /// No description provided for @threadDesktopDisconnected.
  ///
  /// In en, this message translates to:
  /// **'Desktop is not connected'**
  String get threadDesktopDisconnected;

  /// No description provided for @threadNpmScriptsEmpty.
  ///
  /// In en, this message translates to:
  /// **'No package.json scripts found'**
  String get threadNpmScriptsEmpty;

  /// No description provided for @threadNpmScriptsSearchHint.
  ///
  /// In en, this message translates to:
  /// **'Search scripts'**
  String get threadNpmScriptsSearchHint;

  /// No description provided for @threadNpmScriptsNoMatches.
  ///
  /// In en, this message translates to:
  /// **'No matching scripts'**
  String get threadNpmScriptsNoMatches;

  /// No description provided for @threadExtraArgs.
  ///
  /// In en, this message translates to:
  /// **'Extra arguments'**
  String get threadExtraArgs;

  /// No description provided for @threadExtraArgsValue.
  ///
  /// In en, this message translates to:
  /// **'Extra arguments: {args}'**
  String threadExtraArgsValue(Object args);

  /// No description provided for @threadCustomizeScript.
  ///
  /// In en, this message translates to:
  /// **'Customize command'**
  String get threadCustomizeScript;

  /// No description provided for @threadPrefixCommand.
  ///
  /// In en, this message translates to:
  /// **'Leading command'**
  String get threadPrefixCommand;

  /// No description provided for @threadPrefixCommandHint.
  ///
  /// In en, this message translates to:
  /// **'e.g. nvm use 20 && export NODE_ENV=production'**
  String get threadPrefixCommandHint;

  /// No description provided for @threadRun.
  ///
  /// In en, this message translates to:
  /// **'Run'**
  String get threadRun;

  /// No description provided for @threadRunStarting.
  ///
  /// In en, this message translates to:
  /// **'Starting'**
  String get threadRunStarting;

  /// No description provided for @threadRunRunning.
  ///
  /// In en, this message translates to:
  /// **'Running'**
  String get threadRunRunning;

  /// No description provided for @threadRunCompleted.
  ///
  /// In en, this message translates to:
  /// **'Completed'**
  String get threadRunCompleted;

  /// No description provided for @threadRunFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get threadRunFailed;

  /// No description provided for @threadRunStopped.
  ///
  /// In en, this message translates to:
  /// **'Stopped'**
  String get threadRunStopped;

  /// No description provided for @threadStopping.
  ///
  /// In en, this message translates to:
  /// **'Stopping'**
  String get threadStopping;

  /// No description provided for @threadStop.
  ///
  /// In en, this message translates to:
  /// **'Stop'**
  String get threadStop;

  /// No description provided for @threadWaitingCommandOutput.
  ///
  /// In en, this message translates to:
  /// **'Waiting for command output from Desktop...'**
  String get threadWaitingCommandOutput;

  /// No description provided for @threadOutputTruncated.
  ///
  /// In en, this message translates to:
  /// **'Output is too long. Only the latest content is shown.'**
  String get threadOutputTruncated;

  /// No description provided for @threadDelete.
  ///
  /// In en, this message translates to:
  /// **'Delete session'**
  String get threadDelete;

  /// No description provided for @threadDeleteConfirm.
  ///
  /// In en, this message translates to:
  /// **'Delete “{title}”? This cannot be undone.'**
  String threadDeleteConfirm(Object title);

  /// No description provided for @threadDeleted.
  ///
  /// In en, this message translates to:
  /// **'Session deleted'**
  String get threadDeleted;

  /// No description provided for @threadEditGuidanceHint.
  ///
  /// In en, this message translates to:
  /// **'Edit guidance message...'**
  String get threadEditGuidanceHint;

  /// No description provided for @feedOpening.
  ///
  /// In en, this message translates to:
  /// **'Loading conversation'**
  String get feedOpening;

  /// No description provided for @threadProjectionLoading.
  ///
  /// In en, this message translates to:
  /// **'Loading run projection...'**
  String get threadProjectionLoading;

  /// No description provided for @threadProjectionUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Run projection is not ready'**
  String get threadProjectionUnavailable;

  /// No description provided for @threadNoSubagentDetails.
  ///
  /// In en, this message translates to:
  /// **'No subagent details'**
  String get threadNoSubagentDetails;

  /// No description provided for @threadNoToolDetails.
  ///
  /// In en, this message translates to:
  /// **'No tool details'**
  String get threadNoToolDetails;

  /// No description provided for @threadLoadMoreToolDetails.
  ///
  /// In en, this message translates to:
  /// **'Load more details'**
  String get threadLoadMoreToolDetails;

  /// No description provided for @threadRequestingDetails.
  ///
  /// In en, this message translates to:
  /// **'Requesting details...'**
  String get threadRequestingDetails;

  /// No description provided for @threadDetailsFailed.
  ///
  /// In en, this message translates to:
  /// **'Details request failed'**
  String get threadDetailsFailed;

  /// No description provided for @threadNoDetailsResponse.
  ///
  /// In en, this message translates to:
  /// **'No details response received'**
  String get threadNoDetailsResponse;

  /// No description provided for @threadZeroDetails.
  ///
  /// In en, this message translates to:
  /// **'Desktop returned 0 detail records'**
  String get threadZeroDetails;

  /// No description provided for @threadDetailsUnparseable.
  ///
  /// In en, this message translates to:
  /// **'The request was sent, but no parseable detail result was received.'**
  String get threadDetailsUnparseable;

  /// No description provided for @threadDetailsComplete.
  ///
  /// In en, this message translates to:
  /// **'Request completed, kind={kind}, key={key}.'**
  String threadDetailsComplete(Object key, Object kind);

  /// No description provided for @threadEditingGuidance.
  ///
  /// In en, this message translates to:
  /// **'Editing guidance message'**
  String get threadEditingGuidance;

  /// No description provided for @billingTitle.
  ///
  /// In en, this message translates to:
  /// **'Billing'**
  String get billingTitle;

  /// No description provided for @billingComparison.
  ///
  /// In en, this message translates to:
  /// **'Cost comparison'**
  String get billingComparison;

  /// No description provided for @billingUnorchestrated.
  ///
  /// In en, this message translates to:
  /// **'Unorchestrated'**
  String get billingUnorchestrated;

  /// No description provided for @billingPlannerEstimate.
  ///
  /// In en, this message translates to:
  /// **'Estimated at {model} rates'**
  String billingPlannerEstimate(Object model);

  /// No description provided for @billingMainModelEstimate.
  ///
  /// In en, this message translates to:
  /// **'Estimated at main model rates'**
  String get billingMainModelEstimate;

  /// No description provided for @billingEco.
  ///
  /// In en, this message translates to:
  /// **'Mori coding'**
  String get billingEco;

  /// No description provided for @billingEcoSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Actual cost after Mori orchestration'**
  String get billingEcoSubtitle;

  /// No description provided for @billingSavings.
  ///
  /// In en, this message translates to:
  /// **'Savings'**
  String get billingSavings;

  /// No description provided for @billingTokenUsage.
  ///
  /// In en, this message translates to:
  /// **'Token usage'**
  String get billingTokenUsage;

  /// No description provided for @billingInput.
  ///
  /// In en, this message translates to:
  /// **'Input'**
  String get billingInput;

  /// No description provided for @billingOutput.
  ///
  /// In en, this message translates to:
  /// **'Output'**
  String get billingOutput;

  /// No description provided for @billingCacheHitRate.
  ///
  /// In en, this message translates to:
  /// **'Cache hit rate'**
  String get billingCacheHitRate;

  /// No description provided for @billingCacheRead.
  ///
  /// In en, this message translates to:
  /// **'Cache read'**
  String get billingCacheRead;

  /// No description provided for @billingCacheWrite.
  ///
  /// In en, this message translates to:
  /// **'Cache write'**
  String get billingCacheWrite;

  /// No description provided for @billingByModel.
  ///
  /// In en, this message translates to:
  /// **'By model'**
  String get billingByModel;

  /// No description provided for @billingContext.
  ///
  /// In en, this message translates to:
  /// **'Context'**
  String get billingContext;

  /// No description provided for @billingComposition.
  ///
  /// In en, this message translates to:
  /// **'Composition'**
  String get billingComposition;

  /// No description provided for @billingVsUnorchestrated.
  ///
  /// In en, this message translates to:
  /// **'vs. unorchestrated estimate'**
  String get billingVsUnorchestrated;

  /// No description provided for @billingNoComposition.
  ///
  /// In en, this message translates to:
  /// **'No composition details'**
  String get billingNoComposition;

  /// No description provided for @usageNoSavings.
  ///
  /// In en, this message translates to:
  /// **'No savings yet'**
  String get usageNoSavings;

  /// No description provided for @usageSavings.
  ///
  /// In en, this message translates to:
  /// **'Saved {cost}{percent}'**
  String usageSavings(Object cost, Object percent);

  /// No description provided for @usageFull.
  ///
  /// In en, this message translates to:
  /// **'100% full'**
  String get usageFull;

  /// No description provided for @usageNearLimit.
  ///
  /// In en, this message translates to:
  /// **'{percent}% near limit'**
  String usageNearLimit(Object percent);

  /// No description provided for @usageAlmostFull.
  ///
  /// In en, this message translates to:
  /// **'{percent}% almost full'**
  String usageAlmostFull(Object percent);

  /// No description provided for @usageUsed.
  ///
  /// In en, this message translates to:
  /// **'{percent}% used'**
  String usageUsed(Object percent);

  /// No description provided for @usageAccumulating.
  ///
  /// In en, this message translates to:
  /// **'Cost is accumulating...'**
  String get usageAccumulating;

  /// No description provided for @usagePlanHint.
  ///
  /// In en, this message translates to:
  /// **'Tokens and cost from planning will appear here.'**
  String get usagePlanHint;

  /// No description provided for @usageNoRecords.
  ///
  /// In en, this message translates to:
  /// **'No accumulated token or cost records.'**
  String get usageNoRecords;

  /// No description provided for @usageCostPlaceholder.
  ///
  /// In en, this message translates to:
  /// **'Cost — shown after the first model request'**
  String get usageCostPlaceholder;

  /// No description provided for @usageUpdatesPerResponse.
  ///
  /// In en, this message translates to:
  /// **'Usage updates after each model response'**
  String get usageUpdatesPerResponse;

  /// No description provided for @usagePlanUpdates.
  ///
  /// In en, this message translates to:
  /// **'Planning usage updates with model responses'**
  String get usagePlanUpdates;

  /// No description provided for @usageNoContext.
  ///
  /// In en, this message translates to:
  /// **'No context data'**
  String get usageNoContext;

  /// No description provided for @usageContextPlaceholder.
  ///
  /// In en, this message translates to:
  /// **'Context — shown after the first model request'**
  String get usageContextPlaceholder;

  /// No description provided for @diffNoChanges.
  ///
  /// In en, this message translates to:
  /// **'No uncommitted workspace changes'**
  String get diffNoChanges;

  /// No description provided for @diffTruncated.
  ///
  /// In en, this message translates to:
  /// **'The diff is long; some files may not be shown completely'**
  String get diffTruncated;

  /// No description provided for @diffFilesChanged.
  ///
  /// In en, this message translates to:
  /// **'{count} files changed'**
  String diffFilesChanged(Object count);

  /// No description provided for @diffNoContent.
  ///
  /// In en, this message translates to:
  /// **'No diff content'**
  String get diffNoContent;

  /// No description provided for @diffChange.
  ///
  /// In en, this message translates to:
  /// **'Change'**
  String get diffChange;

  /// No description provided for @diffLine.
  ///
  /// In en, this message translates to:
  /// **'Line {start}'**
  String diffLine(int start);

  /// No description provided for @diffLineRange.
  ///
  /// In en, this message translates to:
  /// **'Lines {from}-{to}'**
  String diffLineRange(int from, int to);

  /// No description provided for @commitPushFailed.
  ///
  /// In en, this message translates to:
  /// **'Commit completed, but push failed: {error}'**
  String commitPushFailed(Object error);

  /// No description provided for @commitDestination.
  ///
  /// In en, this message translates to:
  /// **'Commit to'**
  String get commitDestination;

  /// No description provided for @commitNewBranch.
  ///
  /// In en, this message translates to:
  /// **'New branch'**
  String get commitNewBranch;

  /// No description provided for @commitCreateBranch.
  ///
  /// In en, this message translates to:
  /// **'Create branch'**
  String get commitCreateBranch;

  /// No description provided for @commitBranchName.
  ///
  /// In en, this message translates to:
  /// **'Branch name'**
  String get commitBranchName;

  /// No description provided for @commonCreate.
  ///
  /// In en, this message translates to:
  /// **'Create'**
  String get commonCreate;

  /// No description provided for @commitSelectModel.
  ///
  /// In en, this message translates to:
  /// **'Select generation model'**
  String get commitSelectModel;

  /// No description provided for @commitChanges.
  ///
  /// In en, this message translates to:
  /// **'Commit changes'**
  String get commitChanges;

  /// No description provided for @commitFilesSummary.
  ///
  /// In en, this message translates to:
  /// **'{count} files · +{additions} -{deletions}'**
  String commitFilesSummary(int count, int additions, int deletions);

  /// No description provided for @commitLoadingModels.
  ///
  /// In en, this message translates to:
  /// **'Loading models...'**
  String get commitLoadingModels;

  /// No description provided for @commitNoModel.
  ///
  /// In en, this message translates to:
  /// **'No model configured'**
  String get commitNoModel;

  /// No description provided for @commitMessageHint.
  ///
  /// In en, this message translates to:
  /// **'Commit message (leave blank to generate with AI)'**
  String get commitMessageHint;

  /// No description provided for @commitGenerateMessage.
  ///
  /// In en, this message translates to:
  /// **'Generate commit message with AI'**
  String get commitGenerateMessage;

  /// No description provided for @commitIncludeUnstaged.
  ///
  /// In en, this message translates to:
  /// **'Include unstaged changes'**
  String get commitIncludeUnstaged;

  /// No description provided for @commitCommitting.
  ///
  /// In en, this message translates to:
  /// **'Committing...'**
  String get commitCommitting;

  /// No description provided for @commitPushing.
  ///
  /// In en, this message translates to:
  /// **'Pushing...'**
  String get commitPushing;

  /// No description provided for @commitAndPush.
  ///
  /// In en, this message translates to:
  /// **'Commit and push'**
  String get commitAndPush;

  /// No description provided for @commitPushOnlyAhead.
  ///
  /// In en, this message translates to:
  /// **'Push only ({count} ahead)'**
  String commitPushOnlyAhead(Object count);

  /// No description provided for @composerReasoningOff.
  ///
  /// In en, this message translates to:
  /// **'Off'**
  String get composerReasoningOff;

  /// No description provided for @composerReasoningLow.
  ///
  /// In en, this message translates to:
  /// **'Low'**
  String get composerReasoningLow;

  /// No description provided for @composerReasoningMedium.
  ///
  /// In en, this message translates to:
  /// **'Medium'**
  String get composerReasoningMedium;

  /// No description provided for @composerReasoningHigh.
  ///
  /// In en, this message translates to:
  /// **'High'**
  String get composerReasoningHigh;

  /// No description provided for @composerReasoningExtraHigh.
  ///
  /// In en, this message translates to:
  /// **'Extra high'**
  String get composerReasoningExtraHigh;

  /// No description provided for @composerReasoningMaximum.
  ///
  /// In en, this message translates to:
  /// **'Max'**
  String get composerReasoningMaximum;

  /// No description provided for @composerNoSubagents.
  ///
  /// In en, this message translates to:
  /// **'No enabled roles reported for this session'**
  String get composerNoSubagents;

  /// No description provided for @composerOrchestrationNotConfigured.
  ///
  /// In en, this message translates to:
  /// **'Orchestration not configured'**
  String get composerOrchestrationNotConfigured;

  /// No description provided for @composerModel.
  ///
  /// In en, this message translates to:
  /// **'Model'**
  String get composerModel;

  /// No description provided for @composerAcpModelHint.
  ///
  /// In en, this message translates to:
  /// **'Models come from Grok CLI'**
  String get composerAcpModelHint;

  /// No description provided for @composerAcpModelDefault.
  ///
  /// In en, this message translates to:
  /// **'Grok default'**
  String get composerAcpModelDefault;

  /// No description provided for @composerAntigravityModelDefault.
  ///
  /// In en, this message translates to:
  /// **'Antigravity default'**
  String get composerAntigravityModelDefault;

  /// No description provided for @composerAntigravityAccountLocked.
  ///
  /// In en, this message translates to:
  /// **'Account is locked for this session'**
  String get composerAntigravityAccountLocked;

  /// No description provided for @composerAntigravityAccountDisconnected.
  ///
  /// In en, this message translates to:
  /// **'Not signed in'**
  String get composerAntigravityAccountDisconnected;

  /// No description provided for @composerAntigravityAccountUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Unavailable account'**
  String get composerAntigravityAccountUnavailable;

  /// No description provided for @composerRefreshModels.
  ///
  /// In en, this message translates to:
  /// **'Refresh models'**
  String get composerRefreshModels;

  /// No description provided for @composerAcpModelDefaultHint.
  ///
  /// In en, this message translates to:
  /// **'Same as Grok CLI\'s current configuration'**
  String get composerAcpModelDefaultHint;

  /// No description provided for @composerAcpModelCurrent.
  ///
  /// In en, this message translates to:
  /// **'Current'**
  String get composerAcpModelCurrent;

  /// No description provided for @composerAcpModelLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not load models from Grok CLI'**
  String get composerAcpModelLoadFailed;

  /// No description provided for @composerAuxiliaryModel.
  ///
  /// In en, this message translates to:
  /// **'Auxiliary model'**
  String get composerAuxiliaryModel;

  /// No description provided for @composerAuxiliaryModelHint.
  ///
  /// In en, this message translates to:
  /// **'Used for titles and Git commit messages'**
  String get composerAuxiliaryModelHint;

  /// No description provided for @composerAuxiliaryModelManualFallback.
  ///
  /// In en, this message translates to:
  /// **'Sending remains available; titles are not generated and reviews use manual mode'**
  String get composerAuxiliaryModelManualFallback;

  /// No description provided for @composerAuxiliaryModelNeedsMainAgent.
  ///
  /// In en, this message translates to:
  /// **'Configure the main Agent before selecting an auxiliary model'**
  String get composerAuxiliaryModelNeedsMainAgent;

  /// No description provided for @composerVisionModel.
  ///
  /// In en, this message translates to:
  /// **'Vision model'**
  String get composerVisionModel;

  /// No description provided for @composerVisionModelHint.
  ///
  /// In en, this message translates to:
  /// **'Used by the image_view tool; falls back to the main model when unset'**
  String get composerVisionModelHint;

  /// No description provided for @composerVisionModelFollowMain.
  ///
  /// In en, this message translates to:
  /// **'Uses the current main model for vision when unset'**
  String get composerVisionModelFollowMain;

  /// No description provided for @composerVisionModelNeedsMainAgent.
  ///
  /// In en, this message translates to:
  /// **'Configure the main Agent before selecting a vision model'**
  String get composerVisionModelNeedsMainAgent;

  /// No description provided for @composerAuxiliaryModelHintAcp.
  ///
  /// In en, this message translates to:
  /// **'Used for title generation and automatic command approval'**
  String get composerAuxiliaryModelHintAcp;

  /// No description provided for @composerVisionModelHintAcp.
  ///
  /// In en, this message translates to:
  /// **'Used by the image_view tool; falls back to the Grok model when unset'**
  String get composerVisionModelHintAcp;

  /// No description provided for @composerCoreKind.
  ///
  /// In en, this message translates to:
  /// **'Harness'**
  String get composerCoreKind;

  /// No description provided for @auxiliaryModelRequiredForAutoReview.
  ///
  /// In en, this message translates to:
  /// **'Configure an approval model before enabling automatic reviews'**
  String get auxiliaryModelRequiredForAutoReview;

  /// No description provided for @auxiliaryModelAutoReviewFallback.
  ///
  /// In en, this message translates to:
  /// **'No approval model is configured. Switched to manual review and continued sending'**
  String get auxiliaryModelAutoReviewFallback;

  /// No description provided for @composerReasoning.
  ///
  /// In en, this message translates to:
  /// **'Reasoning'**
  String get composerReasoning;

  /// No description provided for @composerReasoningIntensity.
  ///
  /// In en, this message translates to:
  /// **'Reasoning'**
  String get composerReasoningIntensity;

  /// No description provided for @composerAdvanced.
  ///
  /// In en, this message translates to:
  /// **'Advanced'**
  String get composerAdvanced;

  /// No description provided for @composerAux.
  ///
  /// In en, this message translates to:
  /// **'Aux'**
  String get composerAux;

  /// No description provided for @composerVision.
  ///
  /// In en, this message translates to:
  /// **'Vision'**
  String get composerVision;

  /// No description provided for @composerNone.
  ///
  /// In en, this message translates to:
  /// **'None'**
  String get composerNone;

  /// No description provided for @composerOrchestration.
  ///
  /// In en, this message translates to:
  /// **'Orchestration'**
  String get composerOrchestration;

  /// No description provided for @composerSubagents.
  ///
  /// In en, this message translates to:
  /// **'SubAgents'**
  String get composerSubagents;

  /// No description provided for @composerOrchestrationComponents.
  ///
  /// In en, this message translates to:
  /// **'Orchestration components'**
  String get composerOrchestrationComponents;

  /// No description provided for @composerSessionOnly.
  ///
  /// In en, this message translates to:
  /// **'Settings apply only to this session'**
  String get composerSessionOnly;

  /// No description provided for @composerRuntimeCore.
  ///
  /// In en, this message translates to:
  /// **'Harness'**
  String get composerRuntimeCore;

  /// No description provided for @composerRuntimeCoreLocked.
  ///
  /// In en, this message translates to:
  /// **'The Harness is locked for this session'**
  String get composerRuntimeCoreLocked;

  /// No description provided for @composerMainAgent.
  ///
  /// In en, this message translates to:
  /// **'Profile'**
  String get composerMainAgent;

  /// No description provided for @composerMainAgentPrompt.
  ///
  /// In en, this message translates to:
  /// **'Prompt'**
  String get composerMainAgentPrompt;

  /// No description provided for @composerBuiltinMainAgentPrompt.
  ///
  /// In en, this message translates to:
  /// **'Follow built-in agent prompt'**
  String get composerBuiltinMainAgentPrompt;

  /// No description provided for @composerMcpDisabledHint.
  ///
  /// In en, this message translates to:
  /// **'When disabled, this session will not call tools from this server'**
  String get composerMcpDisabledHint;

  /// No description provided for @composerNoSwitchableAgent.
  ///
  /// In en, this message translates to:
  /// **'No switchable Agent is available for this session'**
  String get composerNoSwitchableAgent;

  /// No description provided for @composerNoSwitchableModel.
  ///
  /// In en, this message translates to:
  /// **'The current orchestration has no switchable models'**
  String get composerNoSwitchableModel;

  /// No description provided for @composerNoReasoningOptions.
  ///
  /// In en, this message translates to:
  /// **'The current orchestration has no reasoning options'**
  String get composerNoReasoningOptions;

  /// No description provided for @composerNoOrchestrationResources.
  ///
  /// In en, this message translates to:
  /// **'No orchestration resources available'**
  String get composerNoOrchestrationResources;

  /// No description provided for @composerNoMcpServers.
  ///
  /// In en, this message translates to:
  /// **'No MCP servers configured'**
  String get composerNoMcpServers;

  /// No description provided for @composerNoSkills.
  ///
  /// In en, this message translates to:
  /// **'No Skills available for this project'**
  String get composerNoSkills;

  /// No description provided for @composerSkillsHint.
  ///
  /// In en, this message translates to:
  /// **'Enable available project Skills as needed'**
  String get composerSkillsHint;

  /// No description provided for @composerProjectSkill.
  ///
  /// In en, this message translates to:
  /// **'Project · {layout}'**
  String composerProjectSkill(Object layout);

  /// No description provided for @composerUserSkill.
  ///
  /// In en, this message translates to:
  /// **'User · {layout}'**
  String composerUserSkill(Object layout);

  /// No description provided for @composerNotEnabled.
  ///
  /// In en, this message translates to:
  /// **'Not enabled'**
  String get composerNotEnabled;

  /// No description provided for @composerModelCandidatesHint.
  ///
  /// In en, this message translates to:
  /// **'Only models from the selected main-agent provider are shown'**
  String get composerModelCandidatesHint;

  /// No description provided for @composerModelLocked.
  ///
  /// In en, this message translates to:
  /// **'Models cannot be switched for this session'**
  String get composerModelLocked;

  /// No description provided for @composerModelLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed to load candidate models'**
  String get composerModelLoadFailed;

  /// No description provided for @composerReasoningUnsupported.
  ///
  /// In en, this message translates to:
  /// **'The current model does not support reasoning'**
  String get composerReasoningUnsupported;

  /// No description provided for @composerSessionReasoningOnly.
  ///
  /// In en, this message translates to:
  /// **'Affects only this session'**
  String get composerSessionReasoningOnly;

  /// No description provided for @composerSelectOrchestration.
  ///
  /// In en, this message translates to:
  /// **'Select orchestration'**
  String get composerSelectOrchestration;

  /// No description provided for @composerSelectOrchestrationSelection.
  ///
  /// In en, this message translates to:
  /// **'Select orchestration'**
  String get composerSelectOrchestrationSelection;

  /// No description provided for @composerOrchestrationSummary.
  ///
  /// In en, this message translates to:
  /// **'Orchestration {summary}'**
  String composerOrchestrationSummary(Object summary);

  /// No description provided for @composerSessionSubagentsReadOnly.
  ///
  /// In en, this message translates to:
  /// **'Last reported roles (read-only).'**
  String get composerSessionSubagentsReadOnly;

  /// No description provided for @composerSubagentDraftChooseProject.
  ///
  /// In en, this message translates to:
  /// **'Choose a project to configure SubAgents for this draft.'**
  String get composerSubagentDraftChooseProject;

  /// No description provided for @composerSubagentDraftOnly.
  ///
  /// In en, this message translates to:
  /// **'Only this draft. Project defaults stay unchanged.'**
  String get composerSubagentDraftOnly;

  /// No description provided for @composerSubagentDraftSaved.
  ///
  /// In en, this message translates to:
  /// **'Saved to this draft. Applies to its first message.'**
  String get composerSubagentDraftSaved;

  /// No description provided for @composerSubagentDraftRestore.
  ///
  /// In en, this message translates to:
  /// **'Use project defaults'**
  String get composerSubagentDraftRestore;

  /// No description provided for @composerSubagentDraftReview.
  ///
  /// In en, this message translates to:
  /// **'The project, SubAgents, or main model changed. Review and save these selections again.'**
  String get composerSubagentDraftReview;

  /// No description provided for @composerSubagentDisconnected.
  ///
  /// In en, this message translates to:
  /// **'Connect to the desktop to change Subagents.'**
  String get composerSubagentDisconnected;

  /// No description provided for @composerSubagentLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not read Subagents from the desktop.'**
  String get composerSubagentLoadFailed;

  /// No description provided for @composerSubagentUpgradeHost.
  ///
  /// In en, this message translates to:
  /// **'Update the desktop app to edit Subagents here.'**
  String get composerSubagentUpgradeHost;

  /// No description provided for @composerSubagentHarnessManaged.
  ///
  /// In en, this message translates to:
  /// **'This Harness manages its own roles. They cannot be configured here.'**
  String get composerSubagentHarnessManaged;

  /// No description provided for @composerSubagentWaitForIdle.
  ///
  /// In en, this message translates to:
  /// **'Wait for this conversation to finish its current run before editing.'**
  String get composerSubagentWaitForIdle;

  /// No description provided for @composerSubagentCodexReadOnly.
  ///
  /// In en, this message translates to:
  /// **'This Codex conversation cannot reload its role list now. Wait for it to become idle or start a new conversation.'**
  String get composerSubagentCodexReadOnly;

  /// No description provided for @composerSubagentSavedNextTurn.
  ///
  /// In en, this message translates to:
  /// **'Saved. Codex will apply the changes on the next turn that can delegate.'**
  String get composerSubagentSavedNextTurn;

  /// No description provided for @composerSubagentPendingCodex.
  ///
  /// In en, this message translates to:
  /// **'The saved changes are waiting for a turn that can delegate.'**
  String get composerSubagentPendingCodex;

  /// No description provided for @composerSubagentApplyFailed.
  ///
  /// In en, this message translates to:
  /// **'Codex could not apply the saved configuration.'**
  String get composerSubagentApplyFailed;

  /// No description provided for @composerSubagentSaved.
  ///
  /// In en, this message translates to:
  /// **'Saved to this conversation.'**
  String get composerSubagentSaved;

  /// No description provided for @composerSubagentSaveFailed.
  ///
  /// In en, this message translates to:
  /// **'The desktop did not save these changes. Check the selection and try again.'**
  String get composerSubagentSaveFailed;

  /// No description provided for @composerSubagentSaveConflict.
  ///
  /// In en, this message translates to:
  /// **'The desktop has a newer configuration. Review it before making more changes.'**
  String get composerSubagentSaveConflict;

  /// No description provided for @composerSubagentSaveUncertain.
  ///
  /// In en, this message translates to:
  /// **'Could not verify the save. Reload from the desktop before editing again.'**
  String get composerSubagentSaveUncertain;

  /// No description provided for @composerSubagentNoAvailableRoles.
  ///
  /// In en, this message translates to:
  /// **'No roles are available for this conversation.'**
  String get composerSubagentNoAvailableRoles;

  /// No description provided for @composerSubagentLoginCatalogLoading.
  ///
  /// In en, this message translates to:
  /// **'The current Codex Login account’s model list is not loaded. Refresh or follow the main model.'**
  String get composerSubagentLoginCatalogLoading;

  /// No description provided for @composerSubagentLoadOauth.
  ///
  /// In en, this message translates to:
  /// **'Load models for {account}'**
  String composerSubagentLoadOauth(String account);

  /// No description provided for @composerSubagentRestore.
  ///
  /// In en, this message translates to:
  /// **'Restore the last applied configuration'**
  String get composerSubagentRestore;

  /// No description provided for @composerSubagentFollowMain.
  ///
  /// In en, this message translates to:
  /// **'Follow main model'**
  String get composerSubagentFollowMain;

  /// No description provided for @composerSubagentModel.
  ///
  /// In en, this message translates to:
  /// **'Subagent model'**
  String get composerSubagentModel;

  /// No description provided for @composerSubagentModelDefault.
  ///
  /// In en, this message translates to:
  /// **'Model default'**
  String get composerSubagentModelDefault;

  /// No description provided for @composerSubagentDisableShell.
  ///
  /// In en, this message translates to:
  /// **'Disable shell for this role'**
  String get composerSubagentDisableShell;

  /// No description provided for @composerSubagentCodexBuiltin.
  ///
  /// In en, this message translates to:
  /// **'Built into Codex'**
  String get composerSubagentCodexBuiltin;

  /// No description provided for @composerSubagentRemovedRole.
  ///
  /// In en, this message translates to:
  /// **'Removed role'**
  String get composerSubagentRemovedRole;

  /// No description provided for @composerSubagentMinimal.
  ///
  /// In en, this message translates to:
  /// **'Minimal'**
  String get composerSubagentMinimal;

  /// No description provided for @composerSubagentClaudeContext.
  ///
  /// In en, this message translates to:
  /// **'Claude requires at least 100k tokens of context on both models and in the global limit.'**
  String get composerSubagentClaudeContext;

  /// No description provided for @composerSubagentLoginAccount.
  ///
  /// In en, this message translates to:
  /// **'Use a model from this conversation’s Codex Login account.'**
  String get composerSubagentLoginAccount;

  /// No description provided for @composerSubagentEffortUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Choose a reasoning level confirmed for this model.'**
  String get composerSubagentEffortUnavailable;

  /// No description provided for @composerSubagentRouteUnavailable.
  ///
  /// In en, this message translates to:
  /// **'This route is unavailable. Choose another one or turn off this role.'**
  String get composerSubagentRouteUnavailable;

  /// No description provided for @composerAgents.
  ///
  /// In en, this message translates to:
  /// **'Agents'**
  String get composerAgents;

  /// No description provided for @composerContext.
  ///
  /// In en, this message translates to:
  /// **'Context'**
  String get composerContext;

  /// No description provided for @followUpReorder.
  ///
  /// In en, this message translates to:
  /// **'Drag to reorder messages'**
  String get followUpReorder;

  /// No description provided for @followUpGuide.
  ///
  /// In en, this message translates to:
  /// **'Guide'**
  String get followUpGuide;

  /// No description provided for @followUpToTodo.
  ///
  /// In en, this message translates to:
  /// **'Move to todos'**
  String get followUpToTodo;

  /// No description provided for @followUpMovedToTodo.
  ///
  /// In en, this message translates to:
  /// **'Moved to todos and removed from the send queue.'**
  String get followUpMovedToTodo;

  /// No description provided for @followUpMerge.
  ///
  /// In en, this message translates to:
  /// **'Merge'**
  String get followUpMerge;

  /// No description provided for @followUpMergeQueue.
  ///
  /// In en, this message translates to:
  /// **'Queue'**
  String get followUpMergeQueue;

  /// No description provided for @followUpMergeSplit.
  ///
  /// In en, this message translates to:
  /// **'Split'**
  String get followUpMergeSplit;

  /// No description provided for @followUpMergeSplitFull.
  ///
  /// In en, this message translates to:
  /// **'Split back to queue'**
  String get followUpMergeSplitFull;

  /// No description provided for @followUpMergeRemoveItem.
  ///
  /// In en, this message translates to:
  /// **'Remove from bundle'**
  String get followUpMergeRemoveItem;

  /// No description provided for @followUpMergeSelected.
  ///
  /// In en, this message translates to:
  /// **'{selected}/{total} selected'**
  String followUpMergeSelected(int selected, int total);

  /// No description provided for @followUpMergeNotePlaceholder.
  ///
  /// In en, this message translates to:
  /// **'Optional note before merged items'**
  String get followUpMergeNotePlaceholder;

  /// No description provided for @followUpMergeBadge.
  ///
  /// In en, this message translates to:
  /// **'Merged {count}'**
  String followUpMergeBadge(int count);

  /// No description provided for @followUpMergeBubbleTitle.
  ///
  /// In en, this message translates to:
  /// **'Merged · {count} items'**
  String followUpMergeBubbleTitle(int count);

  /// No description provided for @followUpEdit.
  ///
  /// In en, this message translates to:
  /// **'Edit'**
  String get followUpEdit;

  /// No description provided for @followUpEditing.
  ///
  /// In en, this message translates to:
  /// **'Editing'**
  String get followUpEditing;

  /// No description provided for @followUpQueuePaused.
  ///
  /// In en, this message translates to:
  /// **'Queue paused'**
  String get followUpQueuePaused;

  /// No description provided for @followUpQueuePausedEditing.
  ///
  /// In en, this message translates to:
  /// **'Queue paused until you finish editing'**
  String get followUpQueuePausedEditing;

  /// No description provided for @followUpQueueActive.
  ///
  /// In en, this message translates to:
  /// **'{count} messages are queued'**
  String followUpQueueActive(Object count);

  /// No description provided for @followUpQueuePause.
  ///
  /// In en, this message translates to:
  /// **'Pause'**
  String get followUpQueuePause;

  /// No description provided for @followUpQueueResume.
  ///
  /// In en, this message translates to:
  /// **'Resume'**
  String get followUpQueueResume;

  /// No description provided for @followUpDeleting.
  ///
  /// In en, this message translates to:
  /// **'Deleting...'**
  String get followUpDeleting;

  /// No description provided for @followUpQueuedGuidance.
  ///
  /// In en, this message translates to:
  /// **'Queued guidance messages'**
  String get followUpQueuedGuidance;

  /// No description provided for @followUpImages.
  ///
  /// In en, this message translates to:
  /// **'{count} images'**
  String followUpImages(Object count);

  /// No description provided for @followUpEmptyGuidance.
  ///
  /// In en, this message translates to:
  /// **'Empty guidance message'**
  String get followUpEmptyGuidance;

  /// No description provided for @subagentElapsed.
  ///
  /// In en, this message translates to:
  /// **'Elapsed {duration}'**
  String subagentElapsed(Object duration);

  /// No description provided for @bashApprovalRememberPrefix.
  ///
  /// In en, this message translates to:
  /// **'Yes, and don\'t ask again for commands beginning with '**
  String get bashApprovalRememberPrefix;

  /// No description provided for @mcpApprovalRememberTool.
  ///
  /// In en, this message translates to:
  /// **'Allow this tool without asking again (all conversations on this computer) '**
  String get mcpApprovalRememberTool;

  /// No description provided for @bashApprovalDenyAdjust.
  ///
  /// In en, this message translates to:
  /// **'No, tell Mori how to adjust'**
  String get bashApprovalDenyAdjust;

  /// No description provided for @projectMoreThreads.
  ///
  /// In en, this message translates to:
  /// **'{count} more'**
  String projectMoreThreads(Object count);

  /// No description provided for @projectAwaitingApproval.
  ///
  /// In en, this message translates to:
  /// **'Awaiting approval'**
  String get projectAwaitingApproval;

  /// No description provided for @activityThinkingLabel.
  ///
  /// In en, this message translates to:
  /// **'Thinking'**
  String get activityThinkingLabel;

  /// No description provided for @activitySubagentFallback.
  ///
  /// In en, this message translates to:
  /// **'Subagent'**
  String get activitySubagentFallback;

  /// No description provided for @threadNpmScripts.
  ///
  /// In en, this message translates to:
  /// **'npm scripts'**
  String get threadNpmScripts;

  /// No description provided for @composerAgent.
  ///
  /// In en, this message translates to:
  /// **'Harness'**
  String get composerAgent;

  /// No description provided for @composerMcp.
  ///
  /// In en, this message translates to:
  /// **'MCP'**
  String get composerMcp;

  /// No description provided for @composerIntegrations.
  ///
  /// In en, this message translates to:
  /// **'Integrations'**
  String get composerIntegrations;

  /// No description provided for @composerIntegrationsHint.
  ///
  /// In en, this message translates to:
  /// **'Configure integrations globally on Desktop, then enable them for this session'**
  String get composerIntegrationsHint;

  /// No description provided for @composerIntegrationsLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed to load integrations from Desktop'**
  String get composerIntegrationsLoadFailed;

  /// No description provided for @composerNoIntegrations.
  ///
  /// In en, this message translates to:
  /// **'No integrations are available from Desktop'**
  String get composerNoIntegrations;

  /// No description provided for @composerBrowser.
  ///
  /// In en, this message translates to:
  /// **'Browser'**
  String get composerBrowser;

  /// No description provided for @composerVideoGeneration.
  ///
  /// In en, this message translates to:
  /// **'Video Generation'**
  String get composerVideoGeneration;

  /// No description provided for @composerImageGeneration.
  ///
  /// In en, this message translates to:
  /// **'Creative Drawing'**
  String get composerImageGeneration;

  /// No description provided for @composerComputerUse.
  ///
  /// In en, this message translates to:
  /// **'Computer Use'**
  String get composerComputerUse;

  /// No description provided for @composerSkills.
  ///
  /// In en, this message translates to:
  /// **'Skills'**
  String get composerSkills;

  /// No description provided for @composerPlanMode.
  ///
  /// In en, this message translates to:
  /// **'Plan Mode'**
  String get composerPlanMode;

  /// No description provided for @composerBashReview.
  ///
  /// In en, this message translates to:
  /// **'Bash Review'**
  String get composerBashReview;

  /// No description provided for @errorInvalidServerScheme.
  ///
  /// In en, this message translates to:
  /// **'Supabase URL must use HTTP or HTTPS.'**
  String get errorInvalidServerScheme;

  /// No description provided for @errorDeviceCredentialsRequired.
  ///
  /// In en, this message translates to:
  /// **'Device credentials are required.'**
  String get errorDeviceCredentialsRequired;

  /// No description provided for @errorQuickPairQrOutdated.
  ///
  /// In en, this message translates to:
  /// **'The QR code is missing project or authorization information. Generate a new code from the latest Desktop app.'**
  String get errorQuickPairQrOutdated;

  /// No description provided for @errorServerUnreachable.
  ///
  /// In en, this message translates to:
  /// **'Cannot reach the server. Check the address and network.'**
  String get errorServerUnreachable;

  /// No description provided for @errorWebSocketDisconnected.
  ///
  /// In en, this message translates to:
  /// **'Realtime channel is not connected.'**
  String get errorWebSocketDisconnected;

  /// No description provided for @errorRpcTimeout.
  ///
  /// In en, this message translates to:
  /// **'The Desktop request timed out.'**
  String get errorRpcTimeout;

  /// No description provided for @errorServerUrlRequired.
  ///
  /// In en, this message translates to:
  /// **'Supabase project URL is required.'**
  String get errorServerUrlRequired;

  /// No description provided for @errorAnonKeyRequired.
  ///
  /// In en, this message translates to:
  /// **'Supabase anon key is required.'**
  String get errorAnonKeyRequired;

  /// No description provided for @errorBindingRequired.
  ///
  /// In en, this message translates to:
  /// **'Pair with a Desktop first to open the Realtime channel.'**
  String get errorBindingRequired;

  /// No description provided for @errorConnectionAborted.
  ///
  /// In en, this message translates to:
  /// **'Connection was cancelled.'**
  String get errorConnectionAborted;

  /// No description provided for @errorWebSocketTimeout.
  ///
  /// In en, this message translates to:
  /// **'Realtime connection timed out.'**
  String get errorWebSocketTimeout;

  /// No description provided for @errorRpcFailed.
  ///
  /// In en, this message translates to:
  /// **'The Desktop request failed.'**
  String get errorRpcFailed;

  /// No description provided for @errorDeviceCredentialsMissing.
  ///
  /// In en, this message translates to:
  /// **'Device credentials are missing.'**
  String get errorDeviceCredentialsMissing;

  /// No description provided for @errorServerOutdated.
  ///
  /// In en, this message translates to:
  /// **'Cannot finish QR pairing: pairing-join is not deployed, or the code expired. Deploy Edge Functions, then generate a new QR from Desktop.'**
  String get errorServerOutdated;

  /// No description provided for @errorHttpRequestFailed.
  ///
  /// In en, this message translates to:
  /// **'Request failed with HTTP {status}.'**
  String errorHttpRequestFailed(Object status);

  /// No description provided for @errorNetworkRequestFailed.
  ///
  /// In en, this message translates to:
  /// **'Network request failed.'**
  String get errorNetworkRequestFailed;

  /// No description provided for @errorInvalidPairQr.
  ///
  /// In en, this message translates to:
  /// **'Invalid pairing QR code.'**
  String get errorInvalidPairQr;

  /// No description provided for @authNetwork.
  ///
  /// In en, this message translates to:
  /// **'Cannot connect to the server. Check your network and try again.'**
  String get authNetwork;

  /// No description provided for @authDeviceInactive.
  ///
  /// In en, this message translates to:
  /// **'This device was removed or disabled on the server. Configure the connection again.'**
  String get authDeviceInactive;

  /// No description provided for @authAccountUnusable.
  ///
  /// In en, this message translates to:
  /// **'This account is disabled. Contact an administrator.'**
  String get authAccountUnusable;

  /// No description provided for @authRelogin.
  ///
  /// In en, this message translates to:
  /// **'Your session expired. Sign in again.'**
  String get authRelogin;

  /// No description provided for @authUnknown.
  ///
  /// In en, this message translates to:
  /// **'Connection failed. Try again later.'**
  String get authUnknown;

  /// No description provided for @signOutCleanupFailed.
  ///
  /// In en, this message translates to:
  /// **'Signed out locally, but server cleanup did not complete: {message}'**
  String signOutCleanupFailed(Object message);

  /// No description provided for @speechPermissionDenied.
  ///
  /// In en, this message translates to:
  /// **'Microphone permission is required for cloud speech recognition'**
  String get speechPermissionDenied;

  /// No description provided for @speechUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Cloud speech recognition is unavailable on this device'**
  String get speechUnavailable;

  /// No description provided for @speechBusy.
  ///
  /// In en, this message translates to:
  /// **'The previous cloud speech recognition request is still running'**
  String get speechBusy;

  /// No description provided for @speechNetworkUnavailable.
  ///
  /// In en, this message translates to:
  /// **'The cloud speech recognition service is temporarily unavailable'**
  String get speechNetworkUnavailable;

  /// No description provided for @speechRecognitionFailed.
  ///
  /// In en, this message translates to:
  /// **'Cloud speech recognition failed'**
  String get speechRecognitionFailed;

  /// No description provided for @asrDesktopOffline.
  ///
  /// In en, this message translates to:
  /// **'The connected Desktop is offline'**
  String get asrDesktopOffline;

  /// No description provided for @asrNotConfigured.
  ///
  /// In en, this message translates to:
  /// **'Configure a cloud speech recognition API key on Desktop first'**
  String get asrNotConfigured;

  /// No description provided for @asrCancelled.
  ///
  /// In en, this message translates to:
  /// **'Speech recognition was cancelled'**
  String get asrCancelled;

  /// No description provided for @asrTimeout.
  ///
  /// In en, this message translates to:
  /// **'The cloud speech recognition request timed out'**
  String get asrTimeout;

  /// No description provided for @asrAudioTooLarge.
  ///
  /// In en, this message translates to:
  /// **'The recording is larger than the 10 MB limit'**
  String get asrAudioTooLarge;

  /// No description provided for @asrMissingConfig.
  ///
  /// In en, this message translates to:
  /// **'Cloud speech recognition configuration is missing'**
  String get asrMissingConfig;

  /// No description provided for @asrAuthFailed.
  ///
  /// In en, this message translates to:
  /// **'Cloud speech recognition authentication failed'**
  String get asrAuthFailed;

  /// No description provided for @asrRateLimited.
  ///
  /// In en, this message translates to:
  /// **'Cloud speech recognition is receiving too many requests'**
  String get asrRateLimited;

  /// No description provided for @asrInvalidResponse.
  ///
  /// In en, this message translates to:
  /// **'Cloud speech recognition returned an invalid response'**
  String get asrInvalidResponse;

  /// No description provided for @asrNetwork.
  ///
  /// In en, this message translates to:
  /// **'The cloud speech recognition request failed'**
  String get asrNetwork;

  /// No description provided for @landingOpenProject.
  ///
  /// In en, this message translates to:
  /// **'Open a project to start coding'**
  String get landingOpenProject;

  /// No description provided for @landingHomePrompt.
  ///
  /// In en, this message translates to:
  /// **'What are you working on?'**
  String get landingHomePrompt;

  /// No description provided for @landingProjectPrompt.
  ///
  /// In en, this message translates to:
  /// **'What should we build in {name}?'**
  String landingProjectPrompt(Object name);

  /// No description provided for @composerLandingPlaceholder.
  ///
  /// In en, this message translates to:
  /// **'Ask anything'**
  String get composerLandingPlaceholder;

  /// No description provided for @composerDraftRecoveryPending.
  ///
  /// In en, this message translates to:
  /// **'The previous request did not start. Its content is waiting to be restored.'**
  String get composerDraftRecoveryPending;

  /// No description provided for @composerDraftRecoveryLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not check for content from a request that failed to start.'**
  String get composerDraftRecoveryLoadFailed;

  /// No description provided for @threadFollowUpRefreshFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not refresh queued follow-ups.'**
  String get threadFollowUpRefreshFailed;

  /// No description provided for @composerRestoreDraft.
  ///
  /// In en, this message translates to:
  /// **'Restore'**
  String get composerRestoreDraft;

  /// No description provided for @threadProjectionNoPcSelected.
  ///
  /// In en, this message translates to:
  /// **'Select a PC before requesting projection details'**
  String get threadProjectionNoPcSelected;

  /// No description provided for @threadEarlierHistoryLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed to load earlier conversation history. Pull down at the top to retry.'**
  String get threadEarlierHistoryLoadFailed;

  /// No description provided for @modelCascadeSearchHint.
  ///
  /// In en, this message translates to:
  /// **'Search provider or model…'**
  String get modelCascadeSearchHint;

  /// No description provided for @composerMainModelPickerTitle.
  ///
  /// In en, this message translates to:
  /// **'Select main model'**
  String get composerMainModelPickerTitle;

  /// No description provided for @composerMainModelPickerProvider.
  ///
  /// In en, this message translates to:
  /// **'Provider'**
  String get composerMainModelPickerProvider;

  /// No description provided for @composerMainModelPickerSelectAccount.
  ///
  /// In en, this message translates to:
  /// **'Select an account first'**
  String get composerMainModelPickerSelectAccount;

  /// No description provided for @composerMainModelPickerNoAccounts.
  ///
  /// In en, this message translates to:
  /// **'No available accounts'**
  String get composerMainModelPickerNoAccounts;

  /// No description provided for @composerMainModel.
  ///
  /// In en, this message translates to:
  /// **'Main model'**
  String get composerMainModel;

  /// No description provided for @composerSelectModel.
  ///
  /// In en, this message translates to:
  /// **'Select model'**
  String get composerSelectModel;

  /// No description provided for @composerThinkingEffort.
  ///
  /// In en, this message translates to:
  /// **'Reasoning'**
  String get composerThinkingEffort;

  /// No description provided for @composerSelectThinkingEffort.
  ///
  /// In en, this message translates to:
  /// **'Select reasoning level'**
  String get composerSelectThinkingEffort;

  /// No description provided for @modelCascadeNoMatch.
  ///
  /// In en, this message translates to:
  /// **'No matching models'**
  String get modelCascadeNoMatch;

  /// No description provided for @modelCascadeEmpty.
  ///
  /// In en, this message translates to:
  /// **'No models available'**
  String get modelCascadeEmpty;

  /// No description provided for @modelCascadeVendorOther.
  ///
  /// In en, this message translates to:
  /// **'Other'**
  String get modelCascadeVendorOther;

  /// No description provided for @markdownMermaidRenderError.
  ///
  /// In en, this message translates to:
  /// **'Failed to render Mermaid diagram'**
  String get markdownMermaidRenderError;

  /// No description provided for @markdownMermaidExpand.
  ///
  /// In en, this message translates to:
  /// **'Expand diagram'**
  String get markdownMermaidExpand;

  /// No description provided for @markdownMermaidClosePreview.
  ///
  /// In en, this message translates to:
  /// **'Hide preview'**
  String get markdownMermaidClosePreview;

  /// No description provided for @markdownMermaidOpenPreview.
  ///
  /// In en, this message translates to:
  /// **'Show preview'**
  String get markdownMermaidOpenPreview;

  /// No description provided for @markdownHtmlCardTitle.
  ///
  /// In en, this message translates to:
  /// **'HTML page'**
  String get markdownHtmlCardTitle;

  /// No description provided for @markdownHtmlLineCount.
  ///
  /// In en, this message translates to:
  /// **'{count} lines'**
  String markdownHtmlLineCount(int count);

  /// No description provided for @markdownHtmlOpenPreview.
  ///
  /// In en, this message translates to:
  /// **'Open HTML preview'**
  String get markdownHtmlOpenPreview;

  /// No description provided for @markdownHtmlPreviewTitle.
  ///
  /// In en, this message translates to:
  /// **'HTML preview'**
  String get markdownHtmlPreviewTitle;

  /// No description provided for @markdownTableExpand.
  ///
  /// In en, this message translates to:
  /// **'Expand table'**
  String get markdownTableExpand;

  /// No description provided for @markdownTableLabel.
  ///
  /// In en, this message translates to:
  /// **'table'**
  String get markdownTableLabel;

  /// No description provided for @markdownTableRotateLandscape.
  ///
  /// In en, this message translates to:
  /// **'Landscape view'**
  String get markdownTableRotateLandscape;

  /// No description provided for @markdownTableRotatePortrait.
  ///
  /// In en, this message translates to:
  /// **'Portrait view'**
  String get markdownTableRotatePortrait;

  /// No description provided for @composerApprovalModel.
  ///
  /// In en, this message translates to:
  /// **'Approval model'**
  String get composerApprovalModel;

  /// No description provided for @composerApprovalModelHint.
  ///
  /// In en, this message translates to:
  /// **'Select a chat model for automatic reviews. It can inspect workspace files on demand.'**
  String get composerApprovalModelHint;

  /// No description provided for @composerApprovalModelManualFallback.
  ///
  /// In en, this message translates to:
  /// **'Configure an approval model to enable automatic reviews'**
  String get composerApprovalModelManualFallback;

  /// No description provided for @composerApprovalModelNeedsMainAgent.
  ///
  /// In en, this message translates to:
  /// **'Configure the main Agent before selecting an approval model'**
  String get composerApprovalModelNeedsMainAgent;

  /// No description provided for @composerApprovalModelHintAcp.
  ///
  /// In en, this message translates to:
  /// **'Select a chat model for automatic reviews. It can inspect workspace files on demand.'**
  String get composerApprovalModelHintAcp;

  /// No description provided for @schedulingContent.
  ///
  /// In en, this message translates to:
  /// **'Content'**
  String get schedulingContent;

  /// No description provided for @schedulingTiming.
  ///
  /// In en, this message translates to:
  /// **'When to run'**
  String get schedulingTiming;

  /// No description provided for @schedulingAdvanced.
  ///
  /// In en, this message translates to:
  /// **'Advanced'**
  String get schedulingAdvanced;

  /// No description provided for @schedulingImageLimit.
  ///
  /// In en, this message translates to:
  /// **'You can add up to 20 images.'**
  String get schedulingImageLimit;

  /// No description provided for @schedulingTitle.
  ///
  /// In en, this message translates to:
  /// **'Scheduled tasks'**
  String get schedulingTitle;

  /// No description provided for @schedulingMessages.
  ///
  /// In en, this message translates to:
  /// **'Scheduled messages'**
  String get schedulingMessages;

  /// No description provided for @schedulingNewTask.
  ///
  /// In en, this message translates to:
  /// **'New scheduled task'**
  String get schedulingNewTask;

  /// No description provided for @schedulingNewMessage.
  ///
  /// In en, this message translates to:
  /// **'Add scheduled message'**
  String get schedulingNewMessage;

  /// No description provided for @schedulingEdit.
  ///
  /// In en, this message translates to:
  /// **'Edit schedule'**
  String get schedulingEdit;

  /// No description provided for @schedulingEmpty.
  ///
  /// In en, this message translates to:
  /// **'No schedules yet'**
  String get schedulingEmpty;

  /// No description provided for @schedulingHint.
  ///
  /// In en, this message translates to:
  /// **'Runs on the connected computer. Keep Mori running and the computer awake.'**
  String get schedulingHint;

  /// No description provided for @schedulingTaskHint.
  ///
  /// In en, this message translates to:
  /// **'Each run starts a new conversation. Include all context and expected results.'**
  String get schedulingTaskHint;

  /// No description provided for @schedulingMessageHint.
  ///
  /// In en, this message translates to:
  /// **'Sends to this conversation at the scheduled time, waiting for the current turn if busy.'**
  String get schedulingMessageHint;

  /// No description provided for @schedulingName.
  ///
  /// In en, this message translates to:
  /// **'Name'**
  String get schedulingName;

  /// No description provided for @schedulingOptionalName.
  ///
  /// In en, this message translates to:
  /// **'Name (optional, uses the first line)'**
  String get schedulingOptionalName;

  /// No description provided for @schedulingPrompt.
  ///
  /// In en, this message translates to:
  /// **'Instructions / message'**
  String get schedulingPrompt;

  /// No description provided for @schedulingWorkspace.
  ///
  /// In en, this message translates to:
  /// **'Project directory'**
  String get schedulingWorkspace;

  /// No description provided for @schedulingOtherProject.
  ///
  /// In en, this message translates to:
  /// **'Other directory'**
  String get schedulingOtherProject;

  /// No description provided for @schedulingRuntime.
  ///
  /// In en, this message translates to:
  /// **'Runtime configuration and model'**
  String get schedulingRuntime;

  /// No description provided for @schedulingTrigger.
  ///
  /// In en, this message translates to:
  /// **'Repeat'**
  String get schedulingTrigger;

  /// No description provided for @schedulingOnce.
  ///
  /// In en, this message translates to:
  /// **'Once'**
  String get schedulingOnce;

  /// No description provided for @schedulingInterval.
  ///
  /// In en, this message translates to:
  /// **'Fixed interval'**
  String get schedulingInterval;

  /// No description provided for @schedulingCron.
  ///
  /// In en, this message translates to:
  /// **'Cron'**
  String get schedulingCron;

  /// No description provided for @schedulingDelay.
  ///
  /// In en, this message translates to:
  /// **'After a delay'**
  String get schedulingDelay;

  /// No description provided for @schedulingAt.
  ///
  /// In en, this message translates to:
  /// **'At a specific time'**
  String get schedulingAt;

  /// No description provided for @schedulingDelayMinutes.
  ///
  /// In en, this message translates to:
  /// **'Delay (minutes)'**
  String get schedulingDelayMinutes;

  /// No description provided for @schedulingIntervalMinutes.
  ///
  /// In en, this message translates to:
  /// **'Repeat interval (minutes)'**
  String get schedulingIntervalMinutes;

  /// No description provided for @schedulingLocalTime.
  ///
  /// In en, this message translates to:
  /// **'First run (phone local timezone)'**
  String get schedulingLocalTime;

  /// No description provided for @schedulingCronExpression.
  ///
  /// In en, this message translates to:
  /// **'Cron (minute hour day month weekday)'**
  String get schedulingCronExpression;

  /// No description provided for @schedulingTimezone.
  ///
  /// In en, this message translates to:
  /// **'IANA timezone, e.g. Asia/Shanghai'**
  String get schedulingTimezone;

  /// No description provided for @schedulingCatchUp.
  ///
  /// In en, this message translates to:
  /// **'Catch-up window (minutes, 0–1440)'**
  String get schedulingCatchUp;

  /// No description provided for @schedulingPreview.
  ///
  /// In en, this message translates to:
  /// **'Preview next 5 runs'**
  String get schedulingPreview;

  /// No description provided for @schedulingEnabled.
  ///
  /// In en, this message translates to:
  /// **'Enabled'**
  String get schedulingEnabled;

  /// No description provided for @schedulingPaused.
  ///
  /// In en, this message translates to:
  /// **'Paused / expired'**
  String get schedulingPaused;

  /// No description provided for @schedulingPause.
  ///
  /// In en, this message translates to:
  /// **'Pause'**
  String get schedulingPause;

  /// No description provided for @schedulingResume.
  ///
  /// In en, this message translates to:
  /// **'Enable'**
  String get schedulingResume;

  /// No description provided for @schedulingRunNow.
  ///
  /// In en, this message translates to:
  /// **'Run now'**
  String get schedulingRunNow;

  /// No description provided for @schedulingSendNow.
  ///
  /// In en, this message translates to:
  /// **'Send now'**
  String get schedulingSendNow;

  /// No description provided for @schedulingHistory.
  ///
  /// In en, this message translates to:
  /// **'Run history'**
  String get schedulingHistory;

  /// No description provided for @schedulingNoHistory.
  ///
  /// In en, this message translates to:
  /// **'No runs yet'**
  String get schedulingNoHistory;

  /// No description provided for @schedulingNext.
  ///
  /// In en, this message translates to:
  /// **'Next run'**
  String get schedulingNext;

  /// No description provided for @schedulingOpenThread.
  ///
  /// In en, this message translates to:
  /// **'Open conversation'**
  String get schedulingOpenThread;

  /// No description provided for @schedulingDeleteConfirm.
  ///
  /// In en, this message translates to:
  /// **'Delete this schedule? Conversations already started will continue.'**
  String get schedulingDeleteConfirm;

  /// No description provided for @schedulingRunConfirm.
  ///
  /// In en, this message translates to:
  /// **'Run this schedule now? This consumes the scheduled time for a one-time schedule.'**
  String get schedulingRunConfirm;

  /// No description provided for @schedulingExpired.
  ///
  /// In en, this message translates to:
  /// **'This one-time schedule has expired. Edit it and choose a future time.'**
  String get schedulingExpired;

  /// No description provided for @schedulingRequired.
  ///
  /// In en, this message translates to:
  /// **'Enter the content, valid timing, and a task name and project directory.'**
  String get schedulingRequired;

  /// No description provided for @schedulingConfigRequired.
  ///
  /// In en, this message translates to:
  /// **'Choose a complete runtime configuration and an explicit model.'**
  String get schedulingConfigRequired;

  /// No description provided for @schedulingPending.
  ///
  /// In en, this message translates to:
  /// **'Pending'**
  String get schedulingPending;

  /// No description provided for @schedulingDispatching.
  ///
  /// In en, this message translates to:
  /// **'Starting'**
  String get schedulingDispatching;

  /// No description provided for @schedulingRunning.
  ///
  /// In en, this message translates to:
  /// **'Running'**
  String get schedulingRunning;

  /// No description provided for @schedulingWaitingUser.
  ///
  /// In en, this message translates to:
  /// **'Waiting for you'**
  String get schedulingWaitingUser;

  /// No description provided for @schedulingCompleted.
  ///
  /// In en, this message translates to:
  /// **'Completed'**
  String get schedulingCompleted;

  /// No description provided for @schedulingFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get schedulingFailed;

  /// No description provided for @schedulingSkipped.
  ///
  /// In en, this message translates to:
  /// **'Skipped'**
  String get schedulingSkipped;

  /// No description provided for @schedulingUnknown.
  ///
  /// In en, this message translates to:
  /// **'Unknown'**
  String get schedulingUnknown;

  /// No description provided for @schedulingCancelled.
  ///
  /// In en, this message translates to:
  /// **'Cancelled'**
  String get schedulingCancelled;

  /// No description provided for @schedulingLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Unable to load schedules'**
  String get schedulingLoadFailed;

  /// No description provided for @schedulingSaved.
  ///
  /// In en, this message translates to:
  /// **'Schedule saved'**
  String get schedulingSaved;

  /// No description provided for @todosTitle.
  ///
  /// In en, this message translates to:
  /// **'To-dos'**
  String get todosTitle;

  /// No description provided for @todosSubtitle.
  ///
  /// In en, this message translates to:
  /// **'A clear space for your next step.'**
  String get todosSubtitle;

  /// No description provided for @todosAdd.
  ///
  /// In en, this message translates to:
  /// **'New to-do'**
  String get todosAdd;

  /// No description provided for @todosEdit.
  ///
  /// In en, this message translates to:
  /// **'Edit to-do'**
  String get todosEdit;

  /// No description provided for @todosAllProjects.
  ///
  /// In en, this message translates to:
  /// **'All projects'**
  String get todosAllProjects;

  /// No description provided for @todosProject.
  ///
  /// In en, this message translates to:
  /// **'Choose project'**
  String get todosProject;

  /// No description provided for @todosSearchProjects.
  ///
  /// In en, this message translates to:
  /// **'Search project name or path'**
  String get todosSearchProjects;

  /// No description provided for @todosSearch.
  ///
  /// In en, this message translates to:
  /// **'Search to-dos or projects'**
  String get todosSearch;

  /// No description provided for @todosPending.
  ///
  /// In en, this message translates to:
  /// **'To do'**
  String get todosPending;

  /// No description provided for @todosNotStarted.
  ///
  /// In en, this message translates to:
  /// **'Not started'**
  String get todosNotStarted;

  /// No description provided for @todosInProgress.
  ///
  /// In en, this message translates to:
  /// **'In progress'**
  String get todosInProgress;

  /// No description provided for @todosCompleted.
  ///
  /// In en, this message translates to:
  /// **'Completed'**
  String get todosCompleted;

  /// No description provided for @todosMarkComplete.
  ///
  /// In en, this message translates to:
  /// **'Mark complete'**
  String get todosMarkComplete;

  /// No description provided for @todosMarkPending.
  ///
  /// In en, this message translates to:
  /// **'Mark incomplete'**
  String get todosMarkPending;

  /// No description provided for @todosEmpty.
  ///
  /// In en, this message translates to:
  /// **'Make room for your next step'**
  String get todosEmpty;

  /// No description provided for @todosEmptyHint.
  ///
  /// In en, this message translates to:
  /// **'Save ideas, questions or screenshots, then bring them into a conversation when you are ready.'**
  String get todosEmptyHint;

  /// No description provided for @todosNoResults.
  ///
  /// In en, this message translates to:
  /// **'No matching to-dos'**
  String get todosNoResults;

  /// No description provided for @todosNoResultsHint.
  ///
  /// In en, this message translates to:
  /// **'Try another search or choose a different project.'**
  String get todosNoResultsHint;

  /// No description provided for @todosNoPending.
  ///
  /// In en, this message translates to:
  /// **'Nothing left to do here'**
  String get todosNoPending;

  /// No description provided for @todosNoProjects.
  ///
  /// In en, this message translates to:
  /// **'No projects available. Open a project from Sessions first.'**
  String get todosNoProjects;

  /// No description provided for @todosInputHint.
  ///
  /// In en, this message translates to:
  /// **'What would you like to do? You can add screenshots too…'**
  String get todosInputHint;

  /// No description provided for @todosImagesHint.
  ///
  /// In en, this message translates to:
  /// **'Up to 5 images, 5 MB each'**
  String get todosImagesHint;

  /// No description provided for @todosAddImage.
  ///
  /// In en, this message translates to:
  /// **'Add image'**
  String get todosAddImage;

  /// No description provided for @todosRemoveImage.
  ///
  /// In en, this message translates to:
  /// **'Remove image'**
  String get todosRemoveImage;

  /// No description provided for @todosPreviewImage.
  ///
  /// In en, this message translates to:
  /// **'View image'**
  String get todosPreviewImage;

  /// No description provided for @todosImageInvalid.
  ///
  /// In en, this message translates to:
  /// **'Choose a valid PNG, JPEG, GIF or WebP image.'**
  String get todosImageInvalid;

  /// No description provided for @todosImageTooLarge.
  ///
  /// In en, this message translates to:
  /// **'Images must be no larger than 5 MB.'**
  String get todosImageTooLarge;

  /// No description provided for @todosImageLimit.
  ///
  /// In en, this message translates to:
  /// **'You can add up to 5 images.'**
  String get todosImageLimit;

  /// No description provided for @todosSaved.
  ///
  /// In en, this message translates to:
  /// **'To-do saved'**
  String get todosSaved;

  /// No description provided for @todosDeleted.
  ///
  /// In en, this message translates to:
  /// **'To-do deleted'**
  String get todosDeleted;

  /// No description provided for @todosUndo.
  ///
  /// In en, this message translates to:
  /// **'Undo'**
  String get todosUndo;

  /// No description provided for @todosMore.
  ///
  /// In en, this message translates to:
  /// **'To-do actions'**
  String get todosMore;

  /// No description provided for @todosCompose.
  ///
  /// In en, this message translates to:
  /// **'Bring into conversation'**
  String get todosCompose;

  /// No description provided for @todosNewConversation.
  ///
  /// In en, this message translates to:
  /// **'New conversation'**
  String get todosNewConversation;

  /// No description provided for @todosComposeHint.
  ///
  /// In en, this message translates to:
  /// **'Adds an @todo reference for you to review and send. The Agent reads the latest to-do after sending.'**
  String get todosComposeHint;

  /// No description provided for @todosSearchThreads.
  ///
  /// In en, this message translates to:
  /// **'Search conversations in this project'**
  String get todosSearchThreads;

  /// No description provided for @todosLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Unable to load to-dos'**
  String get todosLoadFailed;

  /// No description provided for @todosConflict.
  ///
  /// In en, this message translates to:
  /// **'This to-do changed on another device. Keep your text, close the editor and reopen it before saving.'**
  String get todosConflict;

  /// No description provided for @todosMissing.
  ///
  /// In en, this message translates to:
  /// **'This to-do or image was deleted. Refresh the list.'**
  String get todosMissing;

  /// No description provided for @todosUpgrade.
  ///
  /// In en, this message translates to:
  /// **'Update Mori on the connected computer to use remote to-dos.'**
  String get todosUpgrade;

  /// No description provided for @todosDiscardTitle.
  ///
  /// In en, this message translates to:
  /// **'Discard changes?'**
  String get todosDiscardTitle;

  /// No description provided for @todosDiscardHint.
  ///
  /// In en, this message translates to:
  /// **'Your unsaved changes will be lost.'**
  String get todosDiscardHint;

  /// No description provided for @todosDiscard.
  ///
  /// In en, this message translates to:
  /// **'Discard'**
  String get todosDiscard;

  /// No description provided for @todosTextLimit.
  ///
  /// In en, this message translates to:
  /// **'To-do text cannot exceed 100,000 characters.'**
  String get todosTextLimit;

  /// No description provided for @codexQuotaTab.
  ///
  /// In en, this message translates to:
  /// **'Usage'**
  String get codexQuotaTab;

  /// No description provided for @codexQuotaTitle.
  ///
  /// In en, this message translates to:
  /// **'ChatGPT Login account usage'**
  String get codexQuotaTitle;

  /// No description provided for @codexQuotaCurrentAccount.
  ///
  /// In en, this message translates to:
  /// **'Session account: {name}'**
  String codexQuotaCurrentAccount(String name);

  /// No description provided for @codexQuotaRemaining.
  ///
  /// In en, this message translates to:
  /// **'{percent}% remaining'**
  String codexQuotaRemaining(String percent);

  /// No description provided for @codexQuotaDays.
  ///
  /// In en, this message translates to:
  /// **'{count}-day quota'**
  String codexQuotaDays(String count);

  /// No description provided for @codexQuotaHours.
  ///
  /// In en, this message translates to:
  /// **'{count}-hour quota'**
  String codexQuotaHours(String count);

  /// No description provided for @codexQuotaResetsAt.
  ///
  /// In en, this message translates to:
  /// **'Resets on {time}'**
  String codexQuotaResetsAt(String time);

  /// No description provided for @codexQuotaResetCount.
  ///
  /// In en, this message translates to:
  /// **'Available resets: {count}'**
  String codexQuotaResetCount(String count);

  /// No description provided for @codexQuotaResetExpiresAt.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 reset} other{{count} resets}} · Expires {time}'**
  String codexQuotaResetExpiresAt(int count, String time);

  /// No description provided for @codexQuotaResetNeverExpires.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 reset · Does not expire} other{{count} resets · Do not expire}}'**
  String codexQuotaResetNeverExpires(int count);

  /// No description provided for @codexQuotaResetExpiryUnknown.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 reset} other{{count} resets}} · Expiry unknown'**
  String codexQuotaResetExpiryUnknown(int count);

  /// No description provided for @codexQuotaResetCreditsUnknown.
  ///
  /// In en, this message translates to:
  /// **'Reset credit count unavailable'**
  String get codexQuotaResetCreditsUnknown;

  /// No description provided for @codexQuotaNoCredit.
  ///
  /// In en, this message translates to:
  /// **'This account has no reset credits'**
  String get codexQuotaNoCredit;

  /// No description provided for @codexQuotaNothingToReset.
  ///
  /// In en, this message translates to:
  /// **'No quota window is available to reset'**
  String get codexQuotaNothingToReset;

  /// No description provided for @codexQuotaSwitching.
  ///
  /// In en, this message translates to:
  /// **'Switching accounts. Reset will be available when complete.'**
  String get codexQuotaSwitching;

  /// No description provided for @codexQuotaSwitchAccount.
  ///
  /// In en, this message translates to:
  /// **'Switch account'**
  String get codexQuotaSwitchAccount;

  /// No description provided for @codexQuotaUseReset.
  ///
  /// In en, this message translates to:
  /// **'Use reset'**
  String get codexQuotaUseReset;

  /// No description provided for @codexQuotaRefresh.
  ///
  /// In en, this message translates to:
  /// **'Refresh usage'**
  String get codexQuotaRefresh;

  /// No description provided for @codexQuotaLoading.
  ///
  /// In en, this message translates to:
  /// **'Loading account usage…'**
  String get codexQuotaLoading;

  /// No description provided for @codexQuotaIdle.
  ///
  /// In en, this message translates to:
  /// **'No usage data yet'**
  String get codexQuotaIdle;

  /// No description provided for @codexQuotaNoAccount.
  ///
  /// In en, this message translates to:
  /// **'No signed-in Codex account selected'**
  String get codexQuotaNoAccount;

  /// No description provided for @codexQuotaSwitchDescription.
  ///
  /// In en, this message translates to:
  /// **'Choose another signed-in account with remaining quota. Usage is checked again before switching.'**
  String get codexQuotaSwitchDescription;

  /// No description provided for @codexQuotaNoCandidates.
  ///
  /// In en, this message translates to:
  /// **'No other signed-in accounts'**
  String get codexQuotaNoCandidates;

  /// No description provided for @codexQuotaSearch.
  ///
  /// In en, this message translates to:
  /// **'Search accounts'**
  String get codexQuotaSearch;

  /// No description provided for @codexQuotaNoResults.
  ///
  /// In en, this message translates to:
  /// **'No matching accounts'**
  String get codexQuotaNoResults;

  /// No description provided for @codexQuotaUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Account unavailable or out of quota. Refresh and choose another account.'**
  String get codexQuotaUnavailable;

  /// No description provided for @codexQuotaUnknown.
  ///
  /// In en, this message translates to:
  /// **'No usage data yet. Refresh to check.'**
  String get codexQuotaUnknown;

  /// No description provided for @codexQuotaExhausted.
  ///
  /// In en, this message translates to:
  /// **'No available quota'**
  String get codexQuotaExhausted;

  /// No description provided for @codexQuotaDisconnected.
  ///
  /// In en, this message translates to:
  /// **'Desktop disconnected. Cannot read usage.'**
  String get codexQuotaDisconnected;

  /// No description provided for @codexQuotaRemoved.
  ///
  /// In en, this message translates to:
  /// **'The active account was removed. Refresh to continue.'**
  String get codexQuotaRemoved;

  /// No description provided for @codexQuotaResetSuccess.
  ///
  /// In en, this message translates to:
  /// **'Usage reset successfully'**
  String get codexQuotaResetSuccess;

  /// No description provided for @codexQuotaUpdatedAt.
  ///
  /// In en, this message translates to:
  /// **'Updated {time}'**
  String codexQuotaUpdatedAt(String time);

  /// No description provided for @codexQuotaBack.
  ///
  /// In en, this message translates to:
  /// **'Back to usage'**
  String get codexQuotaBack;

  /// No description provided for @composerReferencesChoose.
  ///
  /// In en, this message translates to:
  /// **'Add context'**
  String get composerReferencesChoose;

  /// No description provided for @composerReferencesAll.
  ///
  /// In en, this message translates to:
  /// **'All'**
  String get composerReferencesAll;

  /// No description provided for @composerReferencesSsh.
  ///
  /// In en, this message translates to:
  /// **'SSH bookmarks'**
  String get composerReferencesSsh;

  /// No description provided for @composerReferencesWeb.
  ///
  /// In en, this message translates to:
  /// **'Pages'**
  String get composerReferencesWeb;

  /// No description provided for @composerReferencesConversation.
  ///
  /// In en, this message translates to:
  /// **'Chats'**
  String get composerReferencesConversation;

  /// No description provided for @composerReferencesLoading.
  ///
  /// In en, this message translates to:
  /// **'Searching…'**
  String get composerReferencesLoading;

  /// No description provided for @composerReferencesEmpty.
  ///
  /// In en, this message translates to:
  /// **'No matches. Try another name or category.'**
  String get composerReferencesEmpty;

  /// No description provided for @composerReferencesDisconnected.
  ///
  /// In en, this message translates to:
  /// **'Connect to your desktop to choose references.'**
  String get composerReferencesDisconnected;

  /// No description provided for @composerReferencesMore.
  ///
  /// In en, this message translates to:
  /// **'Keep typing to narrow the results.'**
  String get composerReferencesMore;

  /// No description provided for @composerReferencesHint.
  ///
  /// In en, this message translates to:
  /// **'SSH, pages, chats and tools'**
  String get composerReferencesHint;

  /// No description provided for @composerReferencesSpeech.
  ///
  /// In en, this message translates to:
  /// **'Speech generation'**
  String get composerReferencesSpeech;

  /// No description provided for @imagePreviewTitle.
  ///
  /// In en, this message translates to:
  /// **'Image preview'**
  String get imagePreviewTitle;

  /// No description provided for @imageGalleryTitle.
  ///
  /// In en, this message translates to:
  /// **'Media library'**
  String get imageGalleryTitle;

  /// No description provided for @imageSaveToPhotos.
  ///
  /// In en, this message translates to:
  /// **'Save to Photos'**
  String get imageSaveToPhotos;

  /// No description provided for @imageSaving.
  ///
  /// In en, this message translates to:
  /// **'Saving…'**
  String get imageSaving;

  /// No description provided for @imageSavedToPhotos.
  ///
  /// In en, this message translates to:
  /// **'Saved to Photos'**
  String get imageSavedToPhotos;

  /// No description provided for @imageSavePermissionDenied.
  ///
  /// In en, this message translates to:
  /// **'Photo access was denied. Allow adding photos in system settings, then try again.'**
  String get imageSavePermissionDenied;

  /// No description provided for @imageSaveNotEnoughSpace.
  ///
  /// In en, this message translates to:
  /// **'Not enough storage. Free up space and try again.'**
  String get imageSaveNotEnoughSpace;

  /// No description provided for @imageSaveUnsupported.
  ///
  /// In en, this message translates to:
  /// **'Your photo library does not support this image format.'**
  String get imageSaveUnsupported;

  /// No description provided for @imageSaveUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Photo saving is unavailable. Restart the app and try again.'**
  String get imageSaveUnavailable;

  /// No description provided for @imageSaveFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not save this image to Photos. Try again.'**
  String get imageSaveFailed;

  /// No description provided for @imageCopy.
  ///
  /// In en, this message translates to:
  /// **'Copy'**
  String get imageCopy;

  /// No description provided for @imageCopying.
  ///
  /// In en, this message translates to:
  /// **'Copying…'**
  String get imageCopying;

  /// No description provided for @imageCopied.
  ///
  /// In en, this message translates to:
  /// **'Copied'**
  String get imageCopied;

  /// No description provided for @imageCopyFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not copy this image. Try again.'**
  String get imageCopyFailed;

  /// No description provided for @imageCopyUnsupported.
  ///
  /// In en, this message translates to:
  /// **'Copying this image format is not supported.'**
  String get imageCopyUnsupported;

  /// No description provided for @imageCopyUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Image copying is unavailable. Restart the app and try again.'**
  String get imageCopyUnavailable;

  /// No description provided for @desktopDisplayTitle.
  ///
  /// In en, this message translates to:
  /// **'Desktop display and lock'**
  String get desktopDisplayTitle;

  /// No description provided for @desktopPreventAutoLock.
  ///
  /// In en, this message translates to:
  /// **'Prevent automatic locking'**
  String get desktopPreventAutoLock;

  /// No description provided for @desktopDimScreen.
  ///
  /// In en, this message translates to:
  /// **'Set brightness to minimum'**
  String get desktopDimScreen;

  /// No description provided for @desktopAutoLockPrevented.
  ///
  /// In en, this message translates to:
  /// **'Automatic locking is prevented'**
  String get desktopAutoLockPrevented;

  /// No description provided for @desktopAutoLockAllowed.
  ///
  /// In en, this message translates to:
  /// **'Automatic locking is allowed'**
  String get desktopAutoLockAllowed;

  /// No description provided for @desktopScreenDimmed.
  ///
  /// In en, this message translates to:
  /// **'Confirmed at minimum brightness'**
  String get desktopScreenDimmed;

  /// No description provided for @desktopScreenNotDimmed.
  ///
  /// In en, this message translates to:
  /// **'Currently above minimum; enable to dim again'**
  String get desktopScreenNotDimmed;

  /// No description provided for @desktopDisplayUnknown.
  ///
  /// In en, this message translates to:
  /// **'Current state is unknown'**
  String get desktopDisplayUnknown;

  /// No description provided for @desktopDisplayPatrol.
  ///
  /// In en, this message translates to:
  /// **'Patrol'**
  String get desktopDisplayPatrol;

  /// No description provided for @desktopDisplayPatrolHint.
  ///
  /// In en, this message translates to:
  /// **'Check the desktop every 5 seconds while this page is in the foreground'**
  String get desktopDisplayPatrolHint;

  /// No description provided for @desktopDisplayHint.
  ///
  /// In en, this message translates to:
  /// **'Controls the connected desktop. Patrol updates actual state; enable minimum brightness again after another action restores it. Manual locking and lid closing still apply.'**
  String get desktopDisplayHint;

  /// No description provided for @desktopDisplayCheckedAt.
  ///
  /// In en, this message translates to:
  /// **'Last checked: {time}'**
  String desktopDisplayCheckedAt(String time);

  /// No description provided for @desktopDisplayRestorePending.
  ///
  /// In en, this message translates to:
  /// **'Brightness restoration pending; reconnect displays and disable dimming to retry'**
  String get desktopDisplayRestorePending;

  /// No description provided for @desktopDisplayUnsupported.
  ///
  /// In en, this message translates to:
  /// **'Brightness control is unsupported'**
  String get desktopDisplayUnsupported;

  /// No description provided for @desktopDisplayUpgrade.
  ///
  /// In en, this message translates to:
  /// **'This desktop version does not support display controls. Please update Mori.'**
  String get desktopDisplayUpgrade;

  /// No description provided for @desktopDisplayDisabled.
  ///
  /// In en, this message translates to:
  /// **'Turned off'**
  String get desktopDisplayDisabled;

  /// No description provided for @desktopDisplayTurnOff.
  ///
  /// In en, this message translates to:
  /// **'Turn off display'**
  String get desktopDisplayTurnOff;

  /// No description provided for @desktopDisplayTurnOn.
  ///
  /// In en, this message translates to:
  /// **'Turn on display'**
  String get desktopDisplayTurnOn;

  /// No description provided for @desktopDisplayKeepOne.
  ///
  /// In en, this message translates to:
  /// **'At least one display must stay on'**
  String get desktopDisplayKeepOne;

  /// No description provided for @desktopConnectedDisplays.
  ///
  /// In en, this message translates to:
  /// **'Connected displays'**
  String get desktopConnectedDisplays;

  /// No description provided for @desktopInternalDisplay.
  ///
  /// In en, this message translates to:
  /// **'Built-in display {number}'**
  String desktopInternalDisplay(int number);

  /// No description provided for @desktopExternalDisplay.
  ///
  /// In en, this message translates to:
  /// **'External display {number}'**
  String desktopExternalDisplay(int number);

  /// No description provided for @approvalClarificationTitle.
  ///
  /// In en, this message translates to:
  /// **'Answer a question'**
  String get approvalClarificationTitle;

  /// No description provided for @approvalPlanExecutionOptions.
  ///
  /// In en, this message translates to:
  /// **'More plan execution options'**
  String get approvalPlanExecutionOptions;

  /// No description provided for @approvalPlanScheduleExecution.
  ///
  /// In en, this message translates to:
  /// **'Schedule execution'**
  String get approvalPlanScheduleExecution;

  /// No description provided for @approvalPlanExecuteInNewSession.
  ///
  /// In en, this message translates to:
  /// **'Add to new conversation'**
  String get approvalPlanExecuteInNewSession;

  /// No description provided for @approvalPlanDelegateTitle.
  ///
  /// In en, this message translates to:
  /// **'Execute with a subagent'**
  String get approvalPlanDelegateTitle;

  /// No description provided for @approvalPlanDelegateReadOnly.
  ///
  /// In en, this message translates to:
  /// **'Read-only subagent; cannot execute plans'**
  String get approvalPlanDelegateReadOnly;

  /// No description provided for @approvalPlanDelegateMessage.
  ///
  /// In en, this message translates to:
  /// **'Additional instructions for the subagent (optional)'**
  String get approvalPlanDelegateMessage;

  /// No description provided for @approvalPlanDelegateMessageHint.
  ///
  /// In en, this message translates to:
  /// **'For example: add tests first, then implement the API…'**
  String get approvalPlanDelegateMessageHint;

  /// No description provided for @approvalPlanScheduleHint.
  ///
  /// In en, this message translates to:
  /// **'Execute this plan in the current conversation at the chosen time. Edit or cancel it in scheduled messages. If the plan or conversation changes, schedule it again.'**
  String get approvalPlanScheduleHint;

  /// No description provided for @approvalPlanChanged.
  ///
  /// In en, this message translates to:
  /// **'The plan changed or was already handled. Open the current plan again.'**
  String get approvalPlanChanged;

  /// No description provided for @approvalPlanWorkLocationRequired.
  ///
  /// In en, this message translates to:
  /// **'Choose an available work location for the source conversation first.'**
  String get approvalPlanWorkLocationRequired;

  /// No description provided for @approvalPlanReferenceLabel.
  ///
  /// In en, this message translates to:
  /// **'Plan v{version}'**
  String approvalPlanReferenceLabel(int version);

  /// No description provided for @conversationShare.
  ///
  /// In en, this message translates to:
  /// **'Share conversation'**
  String get conversationShare;

  /// No description provided for @conversationShareHint.
  ///
  /// In en, this message translates to:
  /// **'Publish a snapshot of messages and media copies. Anyone with the link can view it. Check the content before sharing.'**
  String get conversationShareHint;

  /// No description provided for @conversationShareCreate.
  ///
  /// In en, this message translates to:
  /// **'Create share link'**
  String get conversationShareCreate;

  /// No description provided for @conversationShareExpires.
  ///
  /// In en, this message translates to:
  /// **'Expires'**
  String get conversationShareExpires;

  /// No description provided for @conversationShareCopy.
  ///
  /// In en, this message translates to:
  /// **'Copy link'**
  String get conversationShareCopy;

  /// No description provided for @conversationSharePreview.
  ///
  /// In en, this message translates to:
  /// **'Preview share'**
  String get conversationSharePreview;

  /// No description provided for @conversationFork.
  ///
  /// In en, this message translates to:
  /// **'Fork conversation'**
  String get conversationFork;

  /// No description provided for @conversationForkHint.
  ///
  /// In en, this message translates to:
  /// **'Create an independent conversation with this message’s text and images in its draft. The working directory is shared; files are not rolled back.'**
  String get conversationForkHint;

  /// No description provided for @conversationOpen.
  ///
  /// In en, this message translates to:
  /// **'Open conversation'**
  String get conversationOpen;

  /// No description provided for @conversationMissing.
  ///
  /// In en, this message translates to:
  /// **'Conversation was deleted or is unavailable'**
  String get conversationMissing;

  /// No description provided for @conversationMessageMissing.
  ///
  /// In en, this message translates to:
  /// **'The original message was deleted or is no longer in the conversation history'**
  String get conversationMessageMissing;

  /// No description provided for @conversationMediaDelete.
  ///
  /// In en, this message translates to:
  /// **'Delete media record'**
  String get conversationMediaDelete;

  /// No description provided for @conversationMediaDeleteHint.
  ///
  /// In en, this message translates to:
  /// **'This media will be removed from the conversation artifacts.'**
  String get conversationMediaDeleteHint;

  /// No description provided for @conversationPlanLinks.
  ///
  /// In en, this message translates to:
  /// **'Plan and execution conversations'**
  String get conversationPlanLinks;

  /// No description provided for @conversationPlanSource.
  ///
  /// In en, this message translates to:
  /// **'Source plan'**
  String get conversationPlanSource;

  /// No description provided for @conversationPlanExecution.
  ///
  /// In en, this message translates to:
  /// **'Execution conversation'**
  String get conversationPlanExecution;

  /// No description provided for @conversationTodoHistory.
  ///
  /// In en, this message translates to:
  /// **'Transfer history'**
  String get conversationTodoHistory;

  /// No description provided for @conversationOpenDraft.
  ///
  /// In en, this message translates to:
  /// **'Open draft'**
  String get conversationOpenDraft;

  /// No description provided for @conversationHistoryError.
  ///
  /// In en, this message translates to:
  /// **'Could not load artifact history'**
  String get conversationHistoryError;

  /// No description provided for @conversationWechat.
  ///
  /// In en, this message translates to:
  /// **'WeChat completion notification'**
  String get conversationWechat;

  /// No description provided for @conversationWechatHint.
  ///
  /// In en, this message translates to:
  /// **'Notify your linked WeChat when this conversation completes. Connect WeChat on the desktop and send Mori a message first.'**
  String get conversationWechatHint;

  /// No description provided for @usageTitle.
  ///
  /// In en, this message translates to:
  /// **'Usage and costs'**
  String get usageTitle;

  /// No description provided for @usageOverview.
  ///
  /// In en, this message translates to:
  /// **'Overview'**
  String get usageOverview;

  /// No description provided for @usageAccountHistory.
  ///
  /// In en, this message translates to:
  /// **'Account history'**
  String get usageAccountHistory;

  /// No description provided for @usagePeriod5h.
  ///
  /// In en, this message translates to:
  /// **'5 hours'**
  String get usagePeriod5h;

  /// No description provided for @usagePeriodDay.
  ///
  /// In en, this message translates to:
  /// **'Day'**
  String get usagePeriodDay;

  /// No description provided for @usagePeriodWeek.
  ///
  /// In en, this message translates to:
  /// **'Week'**
  String get usagePeriodWeek;

  /// No description provided for @usagePeriodMonth.
  ///
  /// In en, this message translates to:
  /// **'Month'**
  String get usagePeriodMonth;

  /// No description provided for @usagePeriodAll.
  ///
  /// In en, this message translates to:
  /// **'All time'**
  String get usagePeriodAll;

  /// No description provided for @usageEstimatedCost.
  ///
  /// In en, this message translates to:
  /// **'Est. cost (USD)'**
  String get usageEstimatedCost;

  /// No description provided for @usageUnpriced.
  ///
  /// In en, this message translates to:
  /// **'Unpriced records'**
  String get usageUnpriced;

  /// No description provided for @usageRecordingFailures.
  ///
  /// In en, this message translates to:
  /// **'Recording failures'**
  String get usageRecordingFailures;

  /// No description provided for @usageTokenDetails.
  ///
  /// In en, this message translates to:
  /// **'Token details'**
  String get usageTokenDetails;

  /// No description provided for @usageTotalTokens.
  ///
  /// In en, this message translates to:
  /// **'Total tokens'**
  String get usageTotalTokens;

  /// No description provided for @usageRecords.
  ///
  /// In en, this message translates to:
  /// **'Request records'**
  String get usageRecords;

  /// No description provided for @usageInput.
  ///
  /// In en, this message translates to:
  /// **'Input tokens'**
  String get usageInput;

  /// No description provided for @usageOutput.
  ///
  /// In en, this message translates to:
  /// **'Output tokens'**
  String get usageOutput;

  /// No description provided for @usageCacheRead.
  ///
  /// In en, this message translates to:
  /// **'Cache reads'**
  String get usageCacheRead;

  /// No description provided for @usageCacheWrite.
  ///
  /// In en, this message translates to:
  /// **'Cache writes'**
  String get usageCacheWrite;

  /// No description provided for @usageReasoning.
  ///
  /// In en, this message translates to:
  /// **'Reasoning tokens (included in output)'**
  String get usageReasoning;

  /// No description provided for @usageTrackingSince.
  ///
  /// In en, this message translates to:
  /// **'Tracking since'**
  String get usageTrackingSince;

  /// No description provided for @usageTimeZone.
  ///
  /// In en, this message translates to:
  /// **'Reporting time zone'**
  String get usageTimeZone;

  /// No description provided for @usageEmpty.
  ///
  /// In en, this message translates to:
  /// **'No usage recorded in this time range'**
  String get usageEmpty;

  /// No description provided for @usageOlder.
  ///
  /// In en, this message translates to:
  /// **'Load older records'**
  String get usageOlder;

  /// No description provided for @usagePrevious.
  ///
  /// In en, this message translates to:
  /// **'Previous period'**
  String get usagePrevious;

  /// No description provided for @usageNext.
  ///
  /// In en, this message translates to:
  /// **'Next period'**
  String get usageNext;

  /// No description provided for @usageAccount.
  ///
  /// In en, this message translates to:
  /// **'Account or provider'**
  String get usageAccount;

  /// No description provided for @usageAllProviders.
  ///
  /// In en, this message translates to:
  /// **'All providers'**
  String get usageAllProviders;

  /// No description provided for @usageAllModels.
  ///
  /// In en, this message translates to:
  /// **'All models'**
  String get usageAllModels;

  /// No description provided for @usageChatgptLogin.
  ///
  /// In en, this message translates to:
  /// **'ChatGPT Login'**
  String get usageChatgptLogin;

  /// No description provided for @usageChatgptOauth.
  ///
  /// In en, this message translates to:
  /// **'ChatGPT OAuth'**
  String get usageChatgptOauth;

  /// No description provided for @usageCustomProvider.
  ///
  /// In en, this message translates to:
  /// **'Custom provider'**
  String get usageCustomProvider;

  /// No description provided for @usageUnknownAccount.
  ///
  /// In en, this message translates to:
  /// **'No accounts available'**
  String get usageUnknownAccount;

  /// No description provided for @conversationSearchLoadingError.
  ///
  /// In en, this message translates to:
  /// **'Could not load search data'**
  String get conversationSearchLoadingError;

  /// No description provided for @schedulingInterrupted.
  ///
  /// In en, this message translates to:
  /// **'Interrupted'**
  String get schedulingInterrupted;

  /// No description provided for @conversationDraftMissing.
  ///
  /// In en, this message translates to:
  /// **'The original draft was sent, cleared, or deleted'**
  String get conversationDraftMissing;

  /// No description provided for @multiAgentsTitle.
  ///
  /// In en, this message translates to:
  /// **'Multi-Agents'**
  String get multiAgentsTitle;

  /// No description provided for @multiAgentsFlowTitle.
  ///
  /// In en, this message translates to:
  /// **'Multi-Agents workflow'**
  String get multiAgentsFlowTitle;

  /// No description provided for @multiAgentsNeedsAttention.
  ///
  /// In en, this message translates to:
  /// **'Needs attention'**
  String get multiAgentsNeedsAttention;

  /// No description provided for @multiAgentsExecutionSessionsCount.
  ///
  /// In en, this message translates to:
  /// **'{count} execution sessions'**
  String multiAgentsExecutionSessionsCount(int count);

  /// No description provided for @multiAgentsStatusPlanning.
  ///
  /// In en, this message translates to:
  /// **'Planning'**
  String get multiAgentsStatusPlanning;

  /// No description provided for @multiAgentsStatusRunning.
  ///
  /// In en, this message translates to:
  /// **'Running'**
  String get multiAgentsStatusRunning;

  /// No description provided for @multiAgentsStatusAwaitingReview.
  ///
  /// In en, this message translates to:
  /// **'Awaiting review'**
  String get multiAgentsStatusAwaitingReview;

  /// No description provided for @multiAgentsStatusAwaitingPlan.
  ///
  /// In en, this message translates to:
  /// **'Awaiting approval'**
  String get multiAgentsStatusAwaitingPlan;

  /// No description provided for @multiAgentsStatusCompleted.
  ///
  /// In en, this message translates to:
  /// **'Accepted'**
  String get multiAgentsStatusCompleted;

  /// No description provided for @multiAgentsStatusPaused.
  ///
  /// In en, this message translates to:
  /// **'Paused'**
  String get multiAgentsStatusPaused;

  /// No description provided for @multiAgentsStatusStopping.
  ///
  /// In en, this message translates to:
  /// **'Stopping'**
  String get multiAgentsStatusStopping;

  /// No description provided for @multiAgentsStatusCancelled.
  ///
  /// In en, this message translates to:
  /// **'Stopped'**
  String get multiAgentsStatusCancelled;

  /// No description provided for @multiAgentsStatusInterrupted.
  ///
  /// In en, this message translates to:
  /// **'Interrupted'**
  String get multiAgentsStatusInterrupted;

  /// No description provided for @multiAgentsStatusQueued.
  ///
  /// In en, this message translates to:
  /// **'Queued'**
  String get multiAgentsStatusQueued;

  /// No description provided for @multiAgentsStatusSucceeded.
  ///
  /// In en, this message translates to:
  /// **'Done'**
  String get multiAgentsStatusSucceeded;

  /// No description provided for @multiAgentsStatusFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get multiAgentsStatusFailed;

  /// No description provided for @multiAgentsStatusBlocked.
  ///
  /// In en, this message translates to:
  /// **'Blocked'**
  String get multiAgentsStatusBlocked;

  /// No description provided for @multiAgentsMainCoordinator.
  ///
  /// In en, this message translates to:
  /// **'Main coordinator'**
  String get multiAgentsMainCoordinator;

  /// No description provided for @multiAgentsConvergenceGate.
  ///
  /// In en, this message translates to:
  /// **'Convergence gate'**
  String get multiAgentsConvergenceGate;

  /// No description provided for @multiAgentsAwaitingDispatch.
  ///
  /// In en, this message translates to:
  /// **'Awaiting dispatch'**
  String get multiAgentsAwaitingDispatch;

  /// No description provided for @multiAgentsNativeSubagentShort.
  ///
  /// In en, this message translates to:
  /// **'Native subagent'**
  String get multiAgentsNativeSubagentShort;

  /// No description provided for @multiAgentsReassignedCount.
  ///
  /// In en, this message translates to:
  /// **'Reassigned {count}'**
  String multiAgentsReassignedCount(int count);

  /// No description provided for @multiAgentsHideReassigned.
  ///
  /// In en, this message translates to:
  /// **'Hide reassigned'**
  String get multiAgentsHideReassigned;

  /// No description provided for @multiAgentsOpenFlowDetails.
  ///
  /// In en, this message translates to:
  /// **'Details'**
  String get multiAgentsOpenFlowDetails;

  /// No description provided for @multiAgentsTapNodeHint.
  ///
  /// In en, this message translates to:
  /// **'Tap a node to inspect or open its session'**
  String get multiAgentsTapNodeHint;

  /// No description provided for @multiAgentsBranchLabel.
  ///
  /// In en, this message translates to:
  /// **'Branch'**
  String get multiAgentsBranchLabel;

  /// No description provided for @multiAgentsAutoSelectAccount.
  ///
  /// In en, this message translates to:
  /// **'Auto account'**
  String get multiAgentsAutoSelectAccount;

  /// No description provided for @multiAgentsPlanVersion.
  ///
  /// In en, this message translates to:
  /// **'Plan v{version}'**
  String multiAgentsPlanVersion(int version);

  /// No description provided for @multiAgentsAgentRequest.
  ///
  /// In en, this message translates to:
  /// **'Agent request'**
  String get multiAgentsAgentRequest;

  /// No description provided for @multiAgentsCompletedProgress.
  ///
  /// In en, this message translates to:
  /// **'Completed {completed} / {total}'**
  String multiAgentsCompletedProgress(int completed, int total);

  /// No description provided for @multiAgentsFilterAll.
  ///
  /// In en, this message translates to:
  /// **'All ({count})'**
  String multiAgentsFilterAll(int count);

  /// No description provided for @multiAgentsFilterActive.
  ///
  /// In en, this message translates to:
  /// **'Active ({count})'**
  String multiAgentsFilterActive(int count);

  /// No description provided for @multiAgentsFilterIssues.
  ///
  /// In en, this message translates to:
  /// **'Issues ({count})'**
  String multiAgentsFilterIssues(int count);

  /// No description provided for @multiAgentsFilterDone.
  ///
  /// In en, this message translates to:
  /// **'Done ({count})'**
  String multiAgentsFilterDone(int count);

  /// No description provided for @multiAgentsOpenSession.
  ///
  /// In en, this message translates to:
  /// **'Session'**
  String get multiAgentsOpenSession;

  /// No description provided for @multiAgentsCurrentSession.
  ///
  /// In en, this message translates to:
  /// **'Current'**
  String get multiAgentsCurrentSession;

  /// No description provided for @multiAgentsBackToParent.
  ///
  /// In en, this message translates to:
  /// **'Main session'**
  String get multiAgentsBackToParent;

  /// No description provided for @multiAgentsMembersBadge.
  ///
  /// In en, this message translates to:
  /// **'Members {current}/{total}'**
  String multiAgentsMembersBadge(int current, int total);

  /// No description provided for @multiAgentsAttemptCount.
  ///
  /// In en, this message translates to:
  /// **'Attempt {attempt}'**
  String multiAgentsAttemptCount(int attempt);

  /// No description provided for @multiAgentsIntegrated.
  ///
  /// In en, this message translates to:
  /// **'Integrated'**
  String get multiAgentsIntegrated;

  /// No description provided for @multiAgentsManuallyIntegrated.
  ///
  /// In en, this message translates to:
  /// **'Manually integrated'**
  String get multiAgentsManuallyIntegrated;

  /// No description provided for @multiAgentsDependencies.
  ///
  /// In en, this message translates to:
  /// **'Depends on'**
  String get multiAgentsDependencies;

  /// No description provided for @multiAgentsTaskCriteria.
  ///
  /// In en, this message translates to:
  /// **'Task & acceptance criteria'**
  String get multiAgentsTaskCriteria;

  /// No description provided for @multiAgentsExecutionResult.
  ///
  /// In en, this message translates to:
  /// **'Execution result'**
  String get multiAgentsExecutionResult;

  /// No description provided for @multiAgentsPreviousAttempts.
  ///
  /// In en, this message translates to:
  /// **'Previous attempts ({count})'**
  String multiAgentsPreviousAttempts(int count);

  /// No description provided for @multiAgentsScopeLabel.
  ///
  /// In en, this message translates to:
  /// **'Scope: '**
  String get multiAgentsScopeLabel;

  /// No description provided for @multiAgentsAcceptanceLabel.
  ///
  /// In en, this message translates to:
  /// **'Acceptance: '**
  String get multiAgentsAcceptanceLabel;

  /// No description provided for @multiAgentsReviewLabel.
  ///
  /// In en, this message translates to:
  /// **'Review: '**
  String get multiAgentsReviewLabel;

  /// No description provided for @multiAgentsIntegrationConflict.
  ///
  /// In en, this message translates to:
  /// **'Integration conflict: '**
  String get multiAgentsIntegrationConflict;

  /// No description provided for @multiAgentsManualIntegration.
  ///
  /// In en, this message translates to:
  /// **'Manual integration: '**
  String get multiAgentsManualIntegration;

  /// No description provided for @multiAgentsWaitingForTasks.
  ///
  /// In en, this message translates to:
  /// **'Waiting for main agent to split and dispatch tasks…'**
  String get multiAgentsWaitingForTasks;

  /// No description provided for @multiAgentsNativeProgress.
  ///
  /// In en, this message translates to:
  /// **'Native subagents: {members}'**
  String multiAgentsNativeProgress(String members);

  /// No description provided for @multiAgentsPauseDispatch.
  ///
  /// In en, this message translates to:
  /// **'Pause dispatch'**
  String get multiAgentsPauseDispatch;

  /// No description provided for @multiAgentsResumeScheduling.
  ///
  /// In en, this message translates to:
  /// **'Resume'**
  String get multiAgentsResumeScheduling;

  /// No description provided for @multiAgentsStopAll.
  ///
  /// In en, this message translates to:
  /// **'Stop all'**
  String get multiAgentsStopAll;

  /// No description provided for @multiAgentsRetryStop.
  ///
  /// In en, this message translates to:
  /// **'Retry stop'**
  String get multiAgentsRetryStop;

  /// No description provided for @multiAgentsStopConfirmTitle.
  ///
  /// In en, this message translates to:
  /// **'Stop Multi-Agents workflow?'**
  String get multiAgentsStopConfirmTitle;

  /// No description provided for @multiAgentsStopConfirmBody.
  ///
  /// In en, this message translates to:
  /// **'This stops all active member sessions and cancels queued tasks.'**
  String get multiAgentsStopConfirmBody;

  /// No description provided for @multiAgentsTaskPromptTitle.
  ///
  /// In en, this message translates to:
  /// **'Multi-Agents task'**
  String get multiAgentsTaskPromptTitle;

  /// No description provided for @multiAgentsTaskPromptShow.
  ///
  /// In en, this message translates to:
  /// **'Show full dispatch instructions'**
  String get multiAgentsTaskPromptShow;

  /// No description provided for @multiAgentsTaskPromptHide.
  ///
  /// In en, this message translates to:
  /// **'Hide full dispatch instructions'**
  String get multiAgentsTaskPromptHide;

  /// No description provided for @multiAgentsPlanExecuteAction.
  ///
  /// In en, this message translates to:
  /// **'Run with Multi-Agents'**
  String get multiAgentsPlanExecuteAction;

  /// No description provided for @multiAgentsPlanPickerTitle.
  ///
  /// In en, this message translates to:
  /// **'Choose Multi-Agents team'**
  String get multiAgentsPlanPickerTitle;

  /// No description provided for @multiAgentsPlanPickerEmpty.
  ///
  /// In en, this message translates to:
  /// **'No Multi-Agents configurations yet. Create one on Desktop first.'**
  String get multiAgentsPlanPickerEmpty;

  /// No description provided for @multiAgentsSessionSummary.
  ///
  /// In en, this message translates to:
  /// **'Independent sessions · {members} members · max {limit} concurrent'**
  String multiAgentsSessionSummary(int members, int limit);

  /// No description provided for @multiAgentsNativeSummary.
  ///
  /// In en, this message translates to:
  /// **'Native subagents · {members} roles'**
  String multiAgentsNativeSummary(int members);

  /// No description provided for @multiAgentsMembersUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Some native subagents are unavailable in this session'**
  String get multiAgentsMembersUnavailable;

  /// No description provided for @multiAgentsLoadFailed.
  ///
  /// In en, this message translates to:
  /// **'Unable to load Multi-Agents status'**
  String get multiAgentsLoadFailed;

  /// No description provided for @grokQuotaTitle.
  ///
  /// In en, this message translates to:
  /// **'Grok account usage'**
  String get grokQuotaTitle;

  /// No description provided for @grokQuotaTotal.
  ///
  /// In en, this message translates to:
  /// **'Monthly total'**
  String get grokQuotaTotal;

  /// No description provided for @grokQuotaAuto.
  ///
  /// In en, this message translates to:
  /// **'Grok models'**
  String get grokQuotaAuto;

  /// No description provided for @grokQuotaApi.
  ///
  /// In en, this message translates to:
  /// **'Other models'**
  String get grokQuotaApi;

  /// No description provided for @grokQuotaNoAccount.
  ///
  /// In en, this message translates to:
  /// **'No Grok account assigned'**
  String get grokQuotaNoAccount;

  /// No description provided for @grokQuotaLogin.
  ///
  /// In en, this message translates to:
  /// **'Authorize and enable the Grok account on your desktop to refresh usage.'**
  String get grokQuotaLogin;

  /// No description provided for @grokQuotaUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Grok usage unavailable'**
  String get grokQuotaUnavailable;

  /// No description provided for @grokQuotaTimeout.
  ///
  /// In en, this message translates to:
  /// **'Grok usage request timed out'**
  String get grokQuotaTimeout;

  /// No description provided for @grokQuotaFailed.
  ///
  /// In en, this message translates to:
  /// **'Grok usage request failed'**
  String get grokQuotaFailed;

  /// No description provided for @antigravityQuotaTitle.
  ///
  /// In en, this message translates to:
  /// **'Antigravity account quota'**
  String get antigravityQuotaTitle;

  /// No description provided for @antigravityQuotaWeekly.
  ///
  /// In en, this message translates to:
  /// **'Weekly quota'**
  String get antigravityQuotaWeekly;

  /// No description provided for @antigravityQuotaModelUnavailable.
  ///
  /// In en, this message translates to:
  /// **'No quota bucket for the current model'**
  String get antigravityQuotaModelUnavailable;

  /// No description provided for @antigravityQuotaOtherModels.
  ///
  /// In en, this message translates to:
  /// **'Other model groups'**
  String get antigravityQuotaOtherModels;

  /// No description provided for @liveActivityNotify.
  ///
  /// In en, this message translates to:
  /// **'Notify me when input is needed or the task is interrupted'**
  String get liveActivityNotify;

  /// No description provided for @liveActivityNotifyCompletion.
  ///
  /// In en, this message translates to:
  /// **'Also notify me when the task completes'**
  String get liveActivityNotifyCompletion;

  /// No description provided for @liveActivityUnavailable.
  ///
  /// In en, this message translates to:
  /// **'The Live Activity is unavailable.'**
  String get liveActivityUnavailable;

  /// No description provided for @liveActivityAutomatic.
  ///
  /// In en, this message translates to:
  /// **'Automatic Live Activities'**
  String get liveActivityAutomatic;

  /// No description provided for @liveActivityAutomaticSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Track a task automatically when it starts on a paired desktop. One conversation at a time.'**
  String get liveActivityAutomaticSubtitle;

  /// No description provided for @liveActivityStop.
  ///
  /// In en, this message translates to:
  /// **'Stop Live Activity'**
  String get liveActivityStop;

  /// No description provided for @liveActivityStart.
  ///
  /// In en, this message translates to:
  /// **'Enable automatic tracking'**
  String get liveActivityStart;

  /// No description provided for @liveActivityShowTitle.
  ///
  /// In en, this message translates to:
  /// **'Show the conversation title in the Live Activity'**
  String get liveActivityShowTitle;

  /// No description provided for @liveActivityLocal.
  ///
  /// In en, this message translates to:
  /// **'On-device Live Activities'**
  String get liveActivityLocal;

  /// No description provided for @liveActivityLocalSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Track tasks while Mori is open and connected. The status may become stale after locking your phone.'**
  String get liveActivityLocalSubtitle;

  /// No description provided for @liveActivityReplyPreview.
  ///
  /// In en, this message translates to:
  /// **'Show Agent reply preview'**
  String get liveActivityReplyPreview;

  /// No description provided for @liveActivityReplyPreviewSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Show up to two lines of the final reply in the Lock Screen Live Activity.'**
  String get liveActivityReplyPreviewSubtitle;

  /// No description provided for @liveActivityAndroidLocal.
  ///
  /// In en, this message translates to:
  /// **'Live task notifications'**
  String get liveActivityAndroidLocal;

  /// No description provided for @liveActivityAndroidLocalSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Track active tasks on your lock screen and shade via a foreground service (status bar chip on Android 16+).'**
  String get liveActivityAndroidLocalSubtitle;

  /// No description provided for @liveActivityAndroidPermissionDenied.
  ///
  /// In en, this message translates to:
  /// **'Allow Mori notifications first to enable live task updates.'**
  String get liveActivityAndroidPermissionDenied;

  /// No description provided for @liveActivityAndroidPromotion.
  ///
  /// In en, this message translates to:
  /// **'Status bar Live Updates'**
  String get liveActivityAndroidPromotion;

  /// No description provided for @liveActivityAndroidPromotionAction.
  ///
  /// In en, this message translates to:
  /// **'Enable'**
  String get liveActivityAndroidPromotionAction;

  /// No description provided for @liveActivityAndroidReplyPreviewSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Show a preview of the final reply in the completion notification.'**
  String get liveActivityAndroidReplyPreviewSubtitle;

  /// No description provided for @liveActivityAndroidStop.
  ///
  /// In en, this message translates to:
  /// **'Stop live notification'**
  String get liveActivityAndroidStop;

  /// No description provided for @settingsAboutAndUpdates.
  ///
  /// In en, this message translates to:
  /// **'About & Updates'**
  String get settingsAboutAndUpdates;

  /// No description provided for @settingsCheckForUpdates.
  ///
  /// In en, this message translates to:
  /// **'Check for updates'**
  String get settingsCheckForUpdates;

  /// No description provided for @settingsCurrentVersion.
  ///
  /// In en, this message translates to:
  /// **'Current version'**
  String get settingsCurrentVersion;

  /// No description provided for @updateBadgeFound.
  ///
  /// In en, this message translates to:
  /// **'v{version} available'**
  String updateBadgeFound(String version);

  /// No description provided for @updateStatusChecking.
  ///
  /// In en, this message translates to:
  /// **'Checking…'**
  String get updateStatusChecking;

  /// No description provided for @updateStatusUpToDate.
  ///
  /// In en, this message translates to:
  /// **'Up to date'**
  String get updateStatusUpToDate;

  /// No description provided for @updateStatusDownloading.
  ///
  /// In en, this message translates to:
  /// **'Downloading {percent}%'**
  String updateStatusDownloading(int percent);

  /// No description provided for @updateStatusPatching.
  ///
  /// In en, this message translates to:
  /// **'Applying patch…'**
  String get updateStatusPatching;

  /// No description provided for @updateStatusReady.
  ///
  /// In en, this message translates to:
  /// **'Ready'**
  String get updateStatusReady;

  /// No description provided for @updateSheetTitleAvailable.
  ///
  /// In en, this message translates to:
  /// **'New Mori update available'**
  String get updateSheetTitleAvailable;

  /// No description provided for @updateSheetTitlePreparing.
  ///
  /// In en, this message translates to:
  /// **'Preparing update'**
  String get updateSheetTitlePreparing;

  /// No description provided for @updateSheetTitleReady.
  ///
  /// In en, this message translates to:
  /// **'Update ready'**
  String get updateSheetTitleReady;

  /// No description provided for @updateSheetTitlePermission.
  ///
  /// In en, this message translates to:
  /// **'Install permission needed'**
  String get updateSheetTitlePermission;

  /// No description provided for @updateChipPatch.
  ///
  /// In en, this message translates to:
  /// **'Delta patch · {size}'**
  String updateChipPatch(String size);

  /// No description provided for @updateChipPatchAbi.
  ///
  /// In en, this message translates to:
  /// **'{abi} delta patch'**
  String updateChipPatchAbi(String abi);

  /// No description provided for @updateChipFullApk.
  ///
  /// In en, this message translates to:
  /// **'{abi} APK · {size}'**
  String updateChipFullApk(String abi, String size);

  /// No description provided for @updateNotesTitle.
  ///
  /// In en, this message translates to:
  /// **'What\'s new'**
  String get updateNotesTitle;

  /// No description provided for @updateNotesEmpty.
  ///
  /// In en, this message translates to:
  /// **'Includes stability and experience improvements.'**
  String get updateNotesEmpty;

  /// No description provided for @updateActionLater.
  ///
  /// In en, this message translates to:
  /// **'Later'**
  String get updateActionLater;

  /// No description provided for @updateActionUpdateNow.
  ///
  /// In en, this message translates to:
  /// **'Update now ({size})'**
  String updateActionUpdateNow(String size);

  /// No description provided for @updateActionRetry.
  ///
  /// In en, this message translates to:
  /// **'Retry ({size})'**
  String updateActionRetry(String size);

  /// No description provided for @updateActionBackground.
  ///
  /// In en, this message translates to:
  /// **'Background'**
  String get updateActionBackground;

  /// No description provided for @updateActionCancel.
  ///
  /// In en, this message translates to:
  /// **'Cancel'**
  String get updateActionCancel;

  /// No description provided for @updateActionInstallNow.
  ///
  /// In en, this message translates to:
  /// **'Install now'**
  String get updateActionInstallNow;

  /// No description provided for @updateActionOpenSettings.
  ///
  /// In en, this message translates to:
  /// **'Open settings'**
  String get updateActionOpenSettings;

  /// No description provided for @updateStageDownloadingPatch.
  ///
  /// In en, this message translates to:
  /// **'Downloading delta patch…'**
  String get updateStageDownloadingPatch;

  /// No description provided for @updateStagePatching.
  ///
  /// In en, this message translates to:
  /// **'Building updated APK…'**
  String get updateStagePatching;

  /// No description provided for @updateStageFallbackFull.
  ///
  /// In en, this message translates to:
  /// **'Patch failed, switching to full APK…'**
  String get updateStageFallbackFull;

  /// No description provided for @updateStageDownloadingFull.
  ///
  /// In en, this message translates to:
  /// **'Downloading full APK…'**
  String get updateStageDownloadingFull;

  /// No description provided for @updateStageVerifying.
  ///
  /// In en, this message translates to:
  /// **'Verifying package integrity…'**
  String get updateStageVerifying;

  /// No description provided for @updateProgressFooter.
  ///
  /// In en, this message translates to:
  /// **'Auto-verifies and installs when done'**
  String get updateProgressFooter;

  /// No description provided for @updateReadyBanner.
  ///
  /// In en, this message translates to:
  /// **'Package verified with SHA-256. Tap Install now to continue.'**
  String get updateReadyBanner;

  /// No description provided for @updatePermissionBody.
  ///
  /// In en, this message translates to:
  /// **'Android requires \"Install unknown apps\" permission for Mori to install updates. Enable it in settings and return here to continue.'**
  String get updatePermissionBody;

  /// No description provided for @updateSnackUpToDate.
  ///
  /// In en, this message translates to:
  /// **'Mori is already up to date.'**
  String get updateSnackUpToDate;

  /// No description provided for @updateErrorTimeout.
  ///
  /// In en, this message translates to:
  /// **'Update request timed out. Please try again.'**
  String get updateErrorTimeout;

  /// No description provided for @updateErrorNetwork.
  ///
  /// In en, this message translates to:
  /// **'Unable to reach GitHub update feed. Check your network connection.'**
  String get updateErrorNetwork;

  /// No description provided for @updateErrorInvalidFeed.
  ///
  /// In en, this message translates to:
  /// **'Update feed metadata is invalid. Please try again later.'**
  String get updateErrorInvalidFeed;

  /// No description provided for @updateErrorUnsupportedAbi.
  ///
  /// In en, this message translates to:
  /// **'No compatible APK is available for this device architecture.'**
  String get updateErrorUnsupportedAbi;

  /// No description provided for @updateErrorDownloadFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed to download the update package. Please try again.'**
  String get updateErrorDownloadFailed;

  /// No description provided for @updateErrorVerificationFailed.
  ///
  /// In en, this message translates to:
  /// **'Update integrity check failed. Please try again.'**
  String get updateErrorVerificationFailed;

  /// No description provided for @updateErrorInstallFailed.
  ///
  /// In en, this message translates to:
  /// **'Unable to open the Android installer. Please try again.'**
  String get updateErrorInstallFailed;

  /// No description provided for @updateErrorGeneric.
  ///
  /// In en, this message translates to:
  /// **'Update failed. Please try again.'**
  String get updateErrorGeneric;

  /// No description provided for @quotaPoolTitle.
  ///
  /// In en, this message translates to:
  /// **'Quota pools'**
  String get quotaPoolTitle;

  /// No description provided for @quotaPoolDescription.
  ///
  /// In en, this message translates to:
  /// **'Recommendations from your pool. You decide when to switch.'**
  String get quotaPoolDescription;

  /// No description provided for @quotaPoolOutsideTitle.
  ///
  /// In en, this message translates to:
  /// **'Outside the pool'**
  String get quotaPoolOutsideTitle;

  /// No description provided for @quotaPoolEmptyMembers.
  ///
  /// In en, this message translates to:
  /// **'No accounts in this pool. Add one below.'**
  String get quotaPoolEmptyMembers;

  /// No description provided for @quotaPoolMemberCount.
  ///
  /// In en, this message translates to:
  /// **'{count} accounts in pool'**
  String quotaPoolMemberCount(String count);

  /// No description provided for @quotaPoolNoAccounts.
  ///
  /// In en, this message translates to:
  /// **'No subscription accounts. Add an account on Desktop first.'**
  String get quotaPoolNoAccounts;

  /// No description provided for @quotaPoolReadFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not load the quota pool. Check your Desktop connection and retry.'**
  String get quotaPoolReadFailed;

  /// No description provided for @quotaPoolActionFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not confirm this change. Check the latest account status before retrying.'**
  String get quotaPoolActionFailed;

  /// No description provided for @quotaPoolSelectionChanged.
  ///
  /// In en, this message translates to:
  /// **'The account or session changed. Check the recommendation again.'**
  String get quotaPoolSelectionChanged;

  /// No description provided for @quotaPoolCurrent.
  ///
  /// In en, this message translates to:
  /// **'Current account'**
  String get quotaPoolCurrent;

  /// No description provided for @quotaPoolRecommended.
  ///
  /// In en, this message translates to:
  /// **'Recommended'**
  String get quotaPoolRecommended;

  /// No description provided for @quotaPoolIneligible.
  ///
  /// In en, this message translates to:
  /// **'Unavailable'**
  String get quotaPoolIneligible;

  /// No description provided for @quotaPoolCachedUnknown.
  ///
  /// In en, this message translates to:
  /// **'Cached quota. Current availability is unconfirmed.'**
  String get quotaPoolCachedUnknown;

  /// No description provided for @quotaPoolQuotaBlocked.
  ///
  /// In en, this message translates to:
  /// **'Quota unavailable or exhausted.'**
  String get quotaPoolQuotaBlocked;

  /// No description provided for @quotaPoolAdd.
  ///
  /// In en, this message translates to:
  /// **'Add to pool'**
  String get quotaPoolAdd;

  /// No description provided for @quotaPoolRemove.
  ///
  /// In en, this message translates to:
  /// **'Remove from pool'**
  String get quotaPoolRemove;

  /// No description provided for @quotaPoolUseAccount.
  ///
  /// In en, this message translates to:
  /// **'Use account'**
  String get quotaPoolUseAccount;

  /// No description provided for @quotaPoolWeekly.
  ///
  /// In en, this message translates to:
  /// **'Weekly'**
  String get quotaPoolWeekly;

  /// No description provided for @quotaPoolFiveHour.
  ///
  /// In en, this message translates to:
  /// **'5-hour'**
  String get quotaPoolFiveHour;

  /// No description provided for @quotaPoolMonthly.
  ///
  /// In en, this message translates to:
  /// **'Monthly'**
  String get quotaPoolMonthly;

  /// No description provided for @quotaPoolOtherWindow.
  ///
  /// In en, this message translates to:
  /// **'Other quota'**
  String get quotaPoolOtherWindow;

  /// No description provided for @quotaPoolWindowMinutes.
  ///
  /// In en, this message translates to:
  /// **'{minutes}-minute window'**
  String quotaPoolWindowMinutes(String minutes);

  /// No description provided for @quotaPoolRemainingCount.
  ///
  /// In en, this message translates to:
  /// **'{count} remaining'**
  String quotaPoolRemainingCount(String count);

  /// No description provided for @quotaPoolWindowUnknown.
  ///
  /// In en, this message translates to:
  /// **'Unknown'**
  String get quotaPoolWindowUnknown;

  /// No description provided for @quotaPoolSuggested.
  ///
  /// In en, this message translates to:
  /// **'Recommended account: {name}'**
  String quotaPoolSuggested(String name);

  /// No description provided for @quotaPoolSuggestedSwitch.
  ///
  /// In en, this message translates to:
  /// **'Quota pool suggests switching from {current} to {target}.'**
  String quotaPoolSuggestedSwitch(String current, String target);

  /// No description provided for @quotaPoolBlockAssistant.
  ///
  /// In en, this message translates to:
  /// **'Account switching is unavailable in the assistant. You can still manage the pool.'**
  String get quotaPoolBlockAssistant;

  /// No description provided for @quotaPoolBlockBusy.
  ///
  /// In en, this message translates to:
  /// **'Wait for the current conversation to finish before switching.'**
  String get quotaPoolBlockBusy;

  /// No description provided for @quotaPoolBlockCodexApi.
  ///
  /// In en, this message translates to:
  /// **'This Codex session uses a non-login route. Account switching is unavailable.'**
  String get quotaPoolBlockCodexApi;

  /// No description provided for @quotaPoolBlockAntigravity.
  ///
  /// In en, this message translates to:
  /// **'This Antigravity conversation cannot switch accounts.'**
  String get quotaPoolBlockAntigravity;

  /// No description provided for @quotaPoolBlockOtherHarness.
  ///
  /// In en, this message translates to:
  /// **'This conversation uses {harness}. You can manage this pool without switching.'**
  String quotaPoolBlockOtherHarness(String harness);

  /// No description provided for @quotaPoolBlockUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Account switching is not available in the current context.'**
  String get quotaPoolBlockUnavailable;
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  Future<AppLocalizations> load(Locale locale) {
    return SynchronousFuture<AppLocalizations>(lookupAppLocalizations(locale));
  }

  @override
  bool isSupported(Locale locale) =>
      <String>['en', 'zh'].contains(locale.languageCode);

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

AppLocalizations lookupAppLocalizations(Locale locale) {
  // Lookup logic when only language code is specified.
  switch (locale.languageCode) {
    case 'en':
      return AppLocalizationsEn();
    case 'zh':
      return AppLocalizationsZh();
  }

  throw FlutterError(
    'AppLocalizations.delegate failed to load unsupported locale "$locale". This is likely '
    'an issue with the localizations generation tool. Please file an issue '
    'on GitHub with a reproducible sample app and the gen-l10n configuration '
    'that was used.',
  );
}

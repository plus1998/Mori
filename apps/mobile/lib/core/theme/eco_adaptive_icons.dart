import 'package:adaptive_platform_ui/adaptive_platform_ui.dart';
import 'package:flutter/material.dart';

import 'eco_icons.dart';

/// SF Symbol name for an [EcoIcons] glyph on iOS 26+ native widgets.
String? ecoIconSfSymbol(IconData icon) {
  return switch (icon) {
    Icons.share_outlined => 'square.and.arrow.up',
    Icons.account_tree_outlined => 'arrow.triangle.branch',
    Icons.notifications_outlined => 'bell',
    Icons.sensors => 'dot.radiowaves.left.and.right',
    Icons.stop_circle_outlined => 'stop.circle',
    Icons.error_outline => 'exclamationmark.circle',
    EcoIcons.sessions => 'bubble.left.and.bubble.right',
    EcoIcons.settings => 'gearshape',
    EcoIcons.desktop => 'display',
    EcoIcons.back => 'arrow.left',
    EcoIcons.goForward => 'arrow.right.circle',
    EcoIcons.refresh => 'arrow.clockwise',
    EcoIcons.qrScan => 'qrcode.viewfinder',
    EcoIcons.folderOpen => 'folder',
    EcoIcons.search => 'magnifyingglass',
    EcoIcons.close => 'xmark',
    EcoIcons.chevronLeft => 'chevron.left',
    EcoIcons.newThread => 'square.and.pencil',
    EcoIcons.more => 'ellipsis.circle',
    EcoIcons.notifications => 'bell',
    EcoIcons.schedule => 'clock',
    EcoIcons.todos => 'checklist',
    EcoIcons.planApproval => 'checklist',
    EcoIcons.codeReview => 'doc.text.magnifyingglass',
    EcoIcons.commitPush => 'arrow.up.doc',
    EcoIcons.pull => 'arrow.down.circle',
    EcoIcons.npmScripts => 'terminal',
    EcoIcons.volume2 => 'speaker.wave.2',
    EcoIcons.speaking => 'waveform',
    EcoIcons.copy => 'doc.on.doc',
    EcoIcons.image => 'photo',
    EcoIcons.images => 'photo.on.rectangle',
    EcoIcons.browser => 'macwindow',
    EcoIcons.subagents => 'person.2',
    EcoIcons.quotaPool => 'gauge.with.dots.needle.50percent',
    _ => null,
  };
}

/// Icon payload for adaptive widgets: SF Symbol [String] on iOS 26+, else [IconData].
dynamic adaptivePlatformIcon(IconData icon) {
  if (PlatformInfo.isIOS26OrHigher()) {
    return ecoIconSfSymbol(icon) ?? icon;
  }
  return icon;
}

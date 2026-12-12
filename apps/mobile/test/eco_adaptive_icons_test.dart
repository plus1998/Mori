import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:eco_mobile/core/theme/eco_adaptive_icons.dart';
import 'package:eco_mobile/core/theme/eco_icons.dart';

void main() {
  test('maps the plan menu icon to an SF Symbol', () {
    expect(ecoIconSfSymbol(EcoIcons.planApproval), 'checklist');
  });

  test('maps the notifications icon to an SF Symbol', () {
    expect(ecoIconSfSymbol(EcoIcons.notifications), 'bell');
  });

  test('maps the refresh icon to an SF Symbol', () {
    expect(ecoIconSfSymbol(EcoIcons.refresh), 'arrow.clockwise');
  });

  test('maps live activity stop and subagents menu icons to SF Symbols', () {
    expect(ecoIconSfSymbol(Icons.stop_circle_outlined), 'stop.circle');
    expect(ecoIconSfSymbol(Icons.sensors), 'dot.radiowaves.left.and.right');
    expect(ecoIconSfSymbol(EcoIcons.subagents), 'person.2');
  });
}

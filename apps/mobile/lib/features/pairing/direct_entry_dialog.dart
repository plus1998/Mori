import 'package:flutter/material.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/network/tailscale_transport.dart';

class DirectEntryDialog extends StatefulWidget {
  const DirectEntryDialog({super.key, this.computer});
  final TailscaleTarget? computer;

  @override
  State<DirectEntryDialog> createState() => _DirectEntryDialogState();
}

class _DirectEntryDialogState extends State<DirectEntryDialog> {
  late final _input = TextEditingController(
    text: widget.computer?.dns ?? widget.computer?.host ?? '',
  );
  String? _error;

  @override
  void dispose() {
    _input.dispose();
    super.dispose();
  }

  void _submit() {
    final l10n = context.l10n;
    final value = _input.text.trim();
    final computer = widget.computer;
    final uri = Uri.tryParse(value);
    final target = computer != null
        ? computer.withAddress(value)
        : uri == null
        ? null
        : TailscaleTarget.parse(uri);
    if (target == null || target.protocol != 2) {
      setState(() {
        _error = computer != null
            ? l10n.directInvalidAddress
            : target == null
            ? l10n.directInvalidLink
            : l10n.directIncompatible;
      });
      return;
    }
    Navigator.pop(context, target);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final edit = widget.computer != null;
    return AlertDialog(
      scrollable: true,
      title: Text(edit ? l10n.directEditAddress : l10n.directEnterLink),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(edit ? l10n.directEditHint : l10n.directLinkHint),
          const SizedBox(height: 18),
          TextField(
            controller: _input,
            autofocus: true,
            autocorrect: false,
            enableSuggestions: false,
            enableIMEPersonalizedLearning: false,
            obscureText: !edit,
            keyboardType: TextInputType.url,
            textInputAction: TextInputAction.done,
            onSubmitted: (_) => _submit(),
            onChanged: (_) {
              if (_error != null) setState(() => _error = null);
            },
            decoration: InputDecoration(
              hintText: edit ? '100.86.12.34' : 'mori://tailscale?…',
              border: const OutlineInputBorder(),
              errorText: _error,
              errorMaxLines: 3,
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.commonCancel),
        ),
        FilledButton(onPressed: _submit, child: Text(l10n.directConnect)),
      ],
    );
  }
}

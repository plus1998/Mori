import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

import 'thread_session_app_bar.dart';

/// Horizontal inset for the activity feed list content.
const threadSessionFeedHorizontalPadding = 12.0;

/// Breathing room between the last feed row and the composer dock.
const threadSessionComposerGap = 28.0;

typedef ThreadSessionFeedBuilder =
    Widget Function(
      BuildContext context,
      double feedBottomInset,
      double controlsBottomInset,
    );

typedef ThreadSessionOverlayBuilder =
    Widget Function(double controlsBottomInset);

/// Lay out the prompt and dock together so every keyboard frame and draft
/// height change leaves the prompt exactly the remaining space.
class ThreadSessionLandingLayout extends StatelessWidget {
  const ThreadSessionLandingLayout({
    super.key,
    required this.prompt,
    required this.composer,
  });

  final String prompt;
  final Widget composer;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(
          child: Stack(
            fit: StackFit.expand,
            children: [
              Padding(
                padding: EdgeInsets.fromLTRB(
                  32,
                  sessionContentTopPadding(context),
                  32,
                  threadSessionComposerGap,
                ),
                child: Center(
                  child: SingleChildScrollView(
                    primary: false,
                    child: Text(
                      prompt,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.headlineSmall
                          ?.copyWith(fontWeight: FontWeight.w600, height: 1.35),
                    ),
                  ),
                ),
              ),
              Positioned(
                top: 0,
                left: 0,
                right: 0,
                height: sessionToolbarFrostHeight(context),
                child: const IgnorePointer(child: SessionTopFrostGradient()),
              ),
            ],
          ),
        ),
        composer,
      ],
    );
  }
}

/// Overlay shell: feed fills the viewport; only the main composer is measured as
/// hard occlusion. Satellites above it remain transparent floating content.
///
/// Feed top inset is [sessionContentTopPadding], independent of frost height
/// ([sessionToolbarFrostHeight] may overshoot for a soft dissolve).
///
/// Header backdrop: [SessionTopFrostGradient] paints under the transparent
/// AppBar — progressive blur + tint.
class ThreadSessionConversationLayout extends StatefulWidget {
  const ThreadSessionConversationLayout({
    super.key,
    required this.feedBuilder,
    required this.composer,
    this.topBanner,
    this.onTopBannerHeightChanged,
    this.floatingComposer,
    this.floatingOverlayBuilder,
    this.foreground,
  });

  final ThreadSessionFeedBuilder feedBuilder;
  final Widget composer;
  final Widget? topBanner;
  final ValueChanged<double>? onTopBannerHeightChanged;
  final Widget? floatingComposer;
  /// Non-occluding overlay (e.g. image display floating gallery).
  final ThreadSessionOverlayBuilder? floatingOverlayBuilder;
  final Widget? foreground;

  @override
  State<ThreadSessionConversationLayout> createState() =>
      _ThreadSessionConversationLayoutState();
}

class _ThreadSessionConversationLayoutState
    extends State<ThreadSessionConversationLayout> {
  double _composerHeight = 0;
  double _floatingComposerHeight = 0;
  double _topBannerHeight = 0;

  @override
  void didUpdateWidget(covariant ThreadSessionConversationLayout oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.topBanner != null &&
        widget.topBanner == null &&
        _topBannerHeight != 0) {
      _topBannerHeight = 0;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) widget.onTopBannerHeightChanged?.call(0);
      });
    }
  }

  void _handleTopBannerSize(Size size) {
    if (!mounted) return;
    final nextHeight = size.height;
    if ((nextHeight - _topBannerHeight).abs() < 0.5) return;
    setState(() => _topBannerHeight = nextHeight);
    widget.onTopBannerHeightChanged?.call(nextHeight);
  }

  void _handleComposerSize(Size size) {
    if (!mounted) return;
    final nextHeight = size.height;
    if ((nextHeight - _composerHeight).abs() < 0.5) return;
    setState(() => _composerHeight = nextHeight);
  }

  void _handleFloatingComposerSize(Size size) {
    if (!mounted) return;
    final nextHeight = size.height;
    if ((nextHeight - _floatingComposerHeight).abs() < 0.5) return;
    setState(() => _floatingComposerHeight = nextHeight);
  }

  @override
  Widget build(BuildContext context) {
    final floatingComposerHeight = widget.floatingComposer == null
        ? 0.0
        : _floatingComposerHeight;
    final feedBottomInset =
        _composerHeight + floatingComposerHeight + threadSessionComposerGap;
    final controlsBottomInset = _composerHeight + floatingComposerHeight;
    final frostHeight = sessionToolbarFrostHeight(context);

    return Stack(
      clipBehavior: Clip.none,
      children: [
        Positioned.fill(
          child: widget.feedBuilder(
            context,
            feedBottomInset,
            controlsBottomInset,
          ),
        ),
        // Frost clipped to AppBar chrome height; IgnorePointer so scroll works under it.
        Positioned(
          top: 0,
          left: 0,
          right: 0,
          height: frostHeight,
          child: const ClipRect(
            child: IgnorePointer(
              child: SessionTopFrostGradient(),
            ),
          ),
        ),
        if (widget.topBanner != null)
          Positioned(
            top: sessionAppBarChromeHeight(context),
            left: 0,
            right: 0,
            child: _MeasureSize(
              onChange: _handleTopBannerSize,
              child: widget.topBanner!,
            ),
          ),
        Positioned(
          key: const ValueKey('composer-dock'),
          left: 0,
          right: 0,
          bottom: 0,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (widget.floatingComposer != null)
                _MeasureSize(
                  onChange: _handleFloatingComposerSize,
                  child: widget.floatingComposer!,
                ),
              // Keep the editable subtree mounted as sync notices appear and disappear.
              _MeasureSize(
                key: const ValueKey('composer-input'),
                onChange: _handleComposerSize,
                child: widget.composer,
              ),
            ],
          ),
        ),
        if (widget.floatingOverlayBuilder != null)
          widget.floatingOverlayBuilder!(controlsBottomInset),
        if (widget.foreground != null)
          Positioned.fill(child: widget.foreground!),
      ],
    );
  }
}

class _MeasureSize extends SingleChildRenderObjectWidget {
  const _MeasureSize({super.key, required this.onChange, required super.child});

  final ValueChanged<Size> onChange;

  @override
  RenderObject createRenderObject(BuildContext context) {
    return _MeasureSizeRenderObject(onChange);
  }

  @override
  void updateRenderObject(
    BuildContext context,
    covariant _MeasureSizeRenderObject renderObject,
  ) {
    renderObject.onChange = onChange;
  }
}

class _MeasureSizeRenderObject extends RenderProxyBox {
  _MeasureSizeRenderObject(this.onChange);

  ValueChanged<Size> onChange;
  Size? _oldSize;

  @override
  void performLayout() {
    super.performLayout();
    final nextSize = size;
    if (_oldSize == nextSize) return;
    _oldSize = nextSize;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!attached) return;
      onChange(nextSize);
    });
  }
}

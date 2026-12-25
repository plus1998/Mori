import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../core/locale/app_localizations_ext.dart';
import '../../core/locale/app_error_localizations.dart';
import '../../core/models/image_display_models.dart';
import '../../core/models/image_view_models.dart';
import '../../core/theme/eco_theme.dart';
import '../../core/widgets/image_memory_lightbox.dart';
import '../../l10n/generated/app_localizations.dart';
import '../composer/composer_stack_card.dart';
import 'media_artifact_player.dart';

typedef ImageDisplayBytesLoader =
    Future<ImageViewReadData> Function(
      String artifactId, {
      void Function(int receivedBytes, int totalBytes)? onProgress,
    });

/// Mobile gallery for `show_media_to_user` artifacts.
///
/// Collapsed: bubble with count on the trailing edge.
/// Expanded: a two-column grid of thumbnails. The paged preview loads originals.
class ImageDisplayFloatingGallery extends StatefulWidget {
  const ImageDisplayFloatingGallery({
    super.key,
    required this.artifacts,
    required this.loadThumbnail,
    required this.loadBytes,
    this.thumbnailQuality = ImageDisplayThumbnailQuality.dataSaver,
    this.controller,
    this.onDeleteArtifact,
    this.bottomInset = 0,
    this.topOffset = 0,
    this.onExpandedChanged,
  });

  final List<ImageDisplayArtifact> artifacts;
  final Future<ImageViewReadData> Function(String artifactId) loadThumbnail;
  final ImageDisplayBytesLoader loadBytes;
  final ImageDisplayThumbnailQuality thumbnailQuality;
  final ImageDisplayFloatingGalleryController? controller;
  final double bottomInset;
  final double topOffset;
  final ValueChanged<bool>? onExpandedChanged;
  final Future<void> Function(String artifactId)? onDeleteArtifact;

  @override
  State<ImageDisplayFloatingGallery> createState() =>
      _ImageDisplayFloatingGalleryState();
}

class ImageDisplayFloatingGalleryController extends ChangeNotifier {
  String? _focusArtifactId;
  var _expandToken = 0;
  var _collapseToken = 0;

  String? get focusArtifactId => _focusArtifactId;
  int get expandToken => _expandToken;
  int get collapseToken => _collapseToken;

  void reveal({String? artifactId}) {
    _focusArtifactId = artifactId;
    _expandToken += 1;
    notifyListeners();
  }

  void collapse() {
    _collapseToken += 1;
    notifyListeners();
  }

  void clearFocus() {
    if (_focusArtifactId == null) return;
    _focusArtifactId = null;
    notifyListeners();
  }
}

class _ThumbLoadState {
  Future<ImageViewReadData>? future;
  ImageViewReadData? data;
  Object? error;
  double? progress;
}

class _ImageDisplayFloatingGalleryState
    extends State<ImageDisplayFloatingGallery>
    with SingleTickerProviderStateMixin {
  final _deleting = <String>{};
  var _expanded = false;
  var _imagePreviewOpen = false;
  var _pulse = false;
  String? _highlightId;
  int _lastSeenCount = 0;
  int _lastExpandToken = 0;
  int _lastCollapseToken = 0;
  late final AnimationController _pulseController;
  final Map<String, _ThumbLoadState> _loads = {};

  @override
  void initState() {
    super.initState();
    _lastSeenCount = widget.artifacts.length;
    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 700),
    );
    widget.controller?.addListener(_onController);
  }

  @override
  void didUpdateWidget(covariant ImageDisplayFloatingGallery oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller?.removeListener(_onController);
      widget.controller?.addListener(_onController);
    }
    final nextCount = widget.artifacts.length;
    if (nextCount > _lastSeenCount) {
      _lastSeenCount = nextCount;
      _triggerPulse();
      final newest = widget.artifacts.isEmpty ? null : widget.artifacts.last.id;
      _highlightId = newest;
    } else {
      _lastSeenCount = nextCount;
    }
    final liveIds = widget.artifacts.map((item) => item.id).toSet();
    _loads.removeWhere((id, _) => !liveIds.contains(id));
    if (oldWidget.thumbnailQuality != widget.thumbnailQuality) {
      for (final artifact in widget.artifacts) {
        if (artifact.isImage) _loads.remove(artifact.id);
      }
    }
    if (_expanded) _loadThumbnails();
  }

  @override
  void dispose() {
    widget.controller?.removeListener(_onController);
    _pulseController.dispose();
    super.dispose();
  }

  void _onController() {
    final controller = widget.controller;
    if (controller == null) return;
    if (controller.collapseToken != _lastCollapseToken) {
      _lastCollapseToken = controller.collapseToken;
      if (_expanded) {
        setState(() => _expanded = false);
        widget.onExpandedChanged?.call(false);
      }
      return;
    }
    if (controller.expandToken != _lastExpandToken) {
      _lastExpandToken = controller.expandToken;
      final wasExpanded = _expanded;
      setState(() {
        _expanded = true;
        _highlightId = controller.focusArtifactId;
      });
      if (!wasExpanded) widget.onExpandedChanged?.call(true);
      _loadThumbnails();
      _triggerPulse();
    }
  }

  void _loadThumbnails() {
    for (final artifact in widget.artifacts) {
      if (artifact.isImage) _ensureLoad(artifact);
    }
  }

  void _expand() {
    if (!_expanded) {
      setState(() => _expanded = true);
      widget.onExpandedChanged?.call(true);
    }
    _loadThumbnails();
  }

  void _collapse() {
    if (!_expanded) return;
    setState(() => _expanded = false);
    widget.onExpandedChanged?.call(false);
  }

  void _triggerPulse() {
    setState(() => _pulse = true);
    unawaited(
      _pulseController.forward(from: 0).then((_) {
        if (!mounted) return;
        setState(() => _pulse = false);
      }),
    );
  }

  _ThumbLoadState _ensureLoad(
    ImageDisplayArtifact artifact, {
    bool force = false,
  }) {
    final artifactId = artifact.id;
    final existing = _loads[artifactId];
    if (!force && existing != null && existing.future != null) {
      return existing;
    }
    final state = _ThumbLoadState();
    _loads[artifactId] = state;
    state.progress = artifact.isImage ? null : 0;
    final future = artifact.isImage
        ? widget.loadThumbnail(artifactId)
        : widget.loadBytes(
            artifactId,
            onProgress: (received, total) {
              if (!mounted || _loads[artifactId] != state) return;
              final denominator = total > 0 ? total : 1;
              setState(() {
                state.progress = (received / denominator).clamp(0.0, 1.0);
              });
            },
          );
    state.future = future;
    unawaited(
      future.then(
        (data) {
          if (!mounted || _loads[artifactId] != state) return;
          setState(() {
            state.data = data;
            state.error = null;
            state.progress = 1;
          });
        },
        onError: (Object error, StackTrace _) {
          if (!mounted || _loads[artifactId] != state) return;
          setState(() {
            state.error = error;
            state.data = null;
            state.progress = null;
          });
        },
      ),
    );
    return state;
  }

  Future<void> _delete(ImageDisplayArtifact artifact) async {
    if (_deleting.contains(artifact.id)) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(context.l10n.conversationMediaDelete),
        content: Text(context.l10n.conversationMediaDeleteHint),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(context.l10n.commonCancel),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(context.l10n.commonDelete),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _deleting.add(artifact.id));
    try {
      await widget.onDeleteArtifact!(artifact.id);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(localizedAppError(error, context.l10n))),
        );
      }
    } finally {
      if (mounted) setState(() => _deleting.remove(artifact.id));
    }
  }

  void _retry(ImageDisplayArtifact artifact) {
    setState(() {
      _ensureLoad(artifact, force: true);
    });
  }

  Future<void> _handleThumbTap(ImageDisplayArtifact artifact) async {
    if (artifact.isImage) {
      await _openImage(artifact);
      return;
    }
    final state = _ensureLoad(artifact);
    if (state.error != null) {
      _retry(artifact);
      return;
    }
    final ImageViewReadData data;
    try {
      data = await state.future!;
    } catch (_) {
      return; // The media card shows the retry action.
    }
    if (!mounted) return;
    await _openMedia(artifact, data);
  }

  Future<void> _openMedia(
    ImageDisplayArtifact artifact,
    ImageViewReadData data,
  ) {
    return showDialog<void>(
      context: context,
      builder: (context) => Dialog(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 640),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ListTile(
                  title: Text(artifact.displayTitle),
                  trailing: IconButton(
                    tooltip: context.l10n.commonClose,
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close),
                  ),
                ),
                MediaArtifactPlayer(data: data),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _openImage(ImageDisplayArtifact artifact) async {
    if (_imagePreviewOpen) return;
    final artifacts = widget.artifacts.reversed
        .where((item) => item.isImage)
        .toList(growable: false);
    final selected = artifacts.indexWhere((item) => item.id == artifact.id);
    _imagePreviewOpen = true;
    try {
      await showImageMemoryLightbox(
        context,
        images: [
          for (final item in artifacts)
            _loads[item.id]?.data?.bytes ?? Uint8List(0),
        ],
        initialIndex: selected,
        titles: [for (final item in artifacts) item.displayTitle],
        loadImage: (index) async =>
            (await widget.loadBytes(artifacts[index].id)).bytes,
      );
    } finally {
      _imagePreviewOpen = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.artifacts.isEmpty) return const SizedBox.shrink();

    final eco = ecoColors(context);
    final media = MediaQuery.of(context);
    final top =
        media.padding.top +
        kToolbarHeight +
        12 +
        (_expanded ? 0 : widget.topOffset);
    final bottom = widget.bottomInset + 12;

    return Positioned(
      top: top,
      left: _expanded ? 12 : null,
      right: 12,
      bottom: bottom,
      child: Align(
        alignment: _expanded ? Alignment.bottomCenter : Alignment.topRight,
        child: AnimatedScale(
          scale: !_expanded && _pulse ? 1.06 : 1,
          duration: MediaQuery.disableAnimationsOf(context)
              ? Duration.zero
              : const Duration(milliseconds: 220),
          curve: Curves.easeOutBack,
          child: _expanded ? _buildExpanded(eco) : _buildCollapsed(eco),
        ),
      ),
    );
  }

  Widget _buildCollapsed(EcoColors eco) {
    final count = widget.artifacts.length;
    return Material(
      color: Colors.transparent,
      child: ComposerStackCard(
        frosted: true,
        stadium: true,
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
        onTap: _expand,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.perm_media_outlined, size: 18, color: eco.accent),
            const SizedBox(width: 6),
            Text(
              '$count',
              style: TextStyle(
                color: eco.composerPillText,
                fontWeight: FontWeight.w700,
                fontSize: 13,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildExpanded(EcoColors eco) {
    final l10n = context.l10n;
    return Container(
      decoration: BoxDecoration(
        color: eco.bgElevated,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(
          color: eco.borderSubtle.withValues(alpha: .5),
          width: .5,
        ),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: .12),
            blurRadius: 28,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxHeight: 400),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 10, 8, 8),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      l10n.imageGalleryTitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        color: eco.textHeading,
                        fontWeight: FontWeight.w600,
                        fontSize: 16,
                      ),
                    ),
                  ),
                  Text(
                    '${widget.artifacts.length}',
                    style: TextStyle(color: eco.textMuted, fontSize: 13),
                  ),
                  const SizedBox(width: 8),
                  IconButton(
                    visualDensity: VisualDensity.compact,
                    tooltip: l10n.commonCollapse,
                    onPressed: _collapse,
                    icon: Icon(
                      Icons.keyboard_arrow_down_rounded,
                      size: 22,
                      color: eco.textMuted,
                    ),
                  ),
                ],
              ),
            ),
            Flexible(
              child: GridView.builder(
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                  maxCrossAxisExtent: 220,
                  crossAxisSpacing: 10,
                  mainAxisSpacing: 10,
                  childAspectRatio: .92,
                ),
                itemCount: widget.artifacts.length,
                itemBuilder: (context, index) {
                  // Keep new screenshots visible within the bounded gallery.
                  final artifact =
                      widget.artifacts[widget.artifacts.length - 1 - index];
                  final load = _loads[artifact.id] ?? _ThumbLoadState();
                  final thumb = _ArtifactThumbRow(
                    artifact: artifact,
                    highlighted: artifact.id == _highlightId,
                    data: load.data,
                    error: load.error,
                    progress: load.progress,
                    onTap: () => unawaited(_handleThumbTap(artifact)),
                    onRetry: () => _retry(artifact),
                  );
                  return Stack(
                    fit: StackFit.expand,
                    children: [
                      thumb,
                      if (widget.onDeleteArtifact != null)
                        Positioned(
                          top: 0,
                          right: 0,
                          child: IconButton(
                            tooltip: l10n.conversationMediaDelete,
                            style: IconButton.styleFrom(
                              backgroundColor: eco.bgElevated,
                            ),
                            onPressed: _deleting.contains(artifact.id)
                                ? null
                                : () => _delete(artifact),
                            icon: _deleting.contains(artifact.id)
                                ? const SizedBox.square(
                                    dimension: 18,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                    ),
                                  )
                                : const Icon(Icons.delete_outline, size: 18),
                          ),
                        ),
                    ],
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ArtifactThumbRow extends StatelessWidget {
  const _ArtifactThumbRow({
    required this.artifact,
    required this.onTap,
    required this.onRetry,
    required this.highlighted,
    this.data,
    this.error,
    this.progress,
  });

  final ImageDisplayArtifact artifact;
  final VoidCallback onTap;
  final VoidCallback onRetry;
  final bool highlighted;
  final ImageViewReadData? data;
  final Object? error;
  final double? progress;

  @override
  Widget build(BuildContext context) {
    final eco = ecoColors(context);
    final l10n = context.l10n;
    return Material(
      color: Colors.transparent,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(
          color: highlighted
              ? eco.accent.withValues(alpha: .6)
              : Colors.transparent,
          width: 1,
        ),
      ),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Padding(
          padding: const EdgeInsets.all(6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: ColoredBox(
                    color: eco.textPrimary.withValues(alpha: .035),
                    child: _buildPreview(eco, l10n),
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Text(
                artifact.displayTitle,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: eco.textPrimary,
                  fontSize: 12,
                  height: 1.25,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildPreview(EcoColors eco, AppLocalizations l10n) {
    final mimeType = data?.mimeType ?? artifact.mimeType;
    if (error == null &&
        (mimeType.startsWith('video/') || mimeType.startsWith('audio/'))) {
      return Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(
            mimeType.startsWith('video/')
                ? Icons.video_library_outlined
                : Icons.audiotrack,
            size: 32,
            color: eco.accent,
          ),
          const SizedBox(height: 8),
          if (progress != null && data == null)
            Text(
              l10n.activityImageDisplayLoadingPercent(
                (progress! * 100).round(),
              ),
            )
          else
            Text(l10n.mediaPlay, style: TextStyle(color: eco.textMuted)),
        ],
      );
    }
    if (data != null) {
      return Image.memory(
        data!.bytes,
        fit: BoxFit.contain,
        filterQuality: FilterQuality.medium,
      );
    }
    final failure = error;
    if (failure is ImageViewReadException &&
        failure.code == ImageViewReadFailureCode.thumbnailQualityUnsupported) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(8),
          child: Text(
            localizedAppError(failure, l10n),
            textAlign: TextAlign.center,
            style: TextStyle(color: eco.textMuted),
          ),
        ),
      );
    }
    if (error != null) {
      return Center(
        child: TextButton.icon(
          onPressed: onRetry,
          icon: const Icon(Icons.refresh, size: 18),
          label: Text(l10n.activityImageDisplayTapToRetry),
          style: TextButton.styleFrom(foregroundColor: eco.textMuted),
        ),
      );
    }
    return const Center(
      child: SizedBox.square(
        dimension: 22,
        child: CircularProgressIndicator(strokeWidth: 2),
      ),
    );
  }
}

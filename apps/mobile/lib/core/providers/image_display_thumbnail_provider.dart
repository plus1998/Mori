import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/image_display_models.dart';

const _storageKey = 'image_display_thumbnail_quality';

ImageDisplayThumbnailQuality readImageDisplayThumbnailQuality(
  SharedPreferences prefs,
) {
  final stored = prefs.getString(_storageKey);
  return ImageDisplayThumbnailQuality.values
          .where((value) => value.name == stored)
          .firstOrNull ??
      ImageDisplayThumbnailQuality.dataSaver;
}

final imageDisplayThumbnailBootstrapProvider =
    Provider<ImageDisplayThumbnailQuality>(
      (ref) => ImageDisplayThumbnailQuality.dataSaver,
    );

final imageDisplayThumbnailQualityProvider =
    NotifierProvider<
      ImageDisplayThumbnailQualityNotifier,
      ImageDisplayThumbnailQuality
    >(ImageDisplayThumbnailQualityNotifier.new);

class ImageDisplayThumbnailQualityNotifier
    extends Notifier<ImageDisplayThumbnailQuality> {
  @override
  ImageDisplayThumbnailQuality build() =>
      ref.watch(imageDisplayThumbnailBootstrapProvider);

  Future<void> setQuality(ImageDisplayThumbnailQuality quality) async {
    final prefs = await SharedPreferences.getInstance();
    if (!await prefs.setString(_storageKey, quality.name)) {
      throw StateError('Could not save thumbnail quality');
    }
    state = quality;
  }
}

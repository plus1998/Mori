#import <AppKit/AppKit.h>
#import <objc/message.h>
#import <objc/runtime.h>
#import <QuartzCore/QuartzCore.h>

// NSGlassEffectView is introduced in macOS 26 (Tahoe). Look it up at runtime
// so CI runners on the macOS 15 SDK (Xcode 16) can still compile this dylib
// without dropping native Liquid Glass support on macOS 26+.
static const NSInteger kMoriGlassEffectViewStyleRegular = 0;

// Use the system material behind Electron's existing content. Both the
// backing view and the installation marker are owned by the content view.
static char moriTrayGlassKey;

__attribute__((visibility("default")))
const char *mori_tray_glass_install(void *nativeView) {
  if (!nativeView) return "Missing native tray view";
  if (![NSThread isMainThread]) return "Tray glass must be installed on the main thread";
  if (NSProcessInfo.processInfo.operatingSystemVersion.majorVersion < 26) {
    return "NSGlassEffectView requires macOS 26 or newer";
  }
  NSView *view = (__bridge NSView *)nativeView;
  NSWindow *window = view.window;
  NSView *host = window.contentView;
  if (!host) return "Tray window has no content view";
  NSView *previous = objc_getAssociatedObject(host, &moriTrayGlassKey);
  if (previous.superview == host) return NULL;
  Class glassClass = NSClassFromString(@"NSGlassEffectView");
  if (!glassClass || ![glassClass isSubclassOfClass:[NSView class]]) {
    return "NSGlassEffectView is unavailable in AppKit";
  }
  // Clip the native rim outside the visible surface. Keep the WebContents
  // as a sibling, so only the backdrop is clipped during window resizing.
  const CGFloat radius = 28;
  const CGFloat bleed = 2;
  NSView *clip = [[NSView alloc] initWithFrame:host.bounds];
  clip.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  clip.wantsLayer = YES;
  clip.layer.cornerRadius = radius;
  clip.layer.masksToBounds = YES;
  NSRect glassFrame = NSInsetRect(clip.bounds, -bleed, -bleed);
  NSView *glass = [[glassClass alloc] initWithFrame:glassFrame];
  if (!glass) return "Failed to allocate NSGlassEffectView";
  SEL setStyleSel = NSSelectorFromString(@"setStyle:");
  if (![glass respondsToSelector:setStyleSel]) {
    return "NSGlassEffectView does not respond to setStyle:";
  }
  ((void (*)(id, SEL, NSInteger))objc_msgSend)(glass, setStyleSel, kMoriGlassEffectViewStyleRegular);
  SEL setCornerRadiusSel = NSSelectorFromString(@"setCornerRadius:");
  if (![glass respondsToSelector:setCornerRadiusSel]) {
    return "NSGlassEffectView does not respond to setCornerRadius:";
  }
  ((void (*)(id, SEL, CGFloat))objc_msgSend)(glass, setCornerRadiusSel, radius + bleed);
  glass.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  window.opaque = NO;
  window.backgroundColor = NSColor.clearColor;
  [clip addSubview:glass];
  [host addSubview:clip positioned:NSWindowBelow relativeTo:nil];
  if (glass.superview != clip || clip.superview != host) return "Failed to attach NSGlassEffectView";
  objc_setAssociatedObject(host, &moriTrayGlassKey, clip, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  return NULL;
}

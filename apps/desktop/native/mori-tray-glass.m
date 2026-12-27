#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#import <QuartzCore/QuartzCore.h>

// Use the system material behind Electron's existing content. Both the
// backing view and the installation marker are owned by the content view.
static char moriTrayGlassKey;

__attribute__((visibility("default")))
const char *mori_tray_glass_install(void *nativeView) {
  if (!nativeView) return "Missing native tray view";
  if (![NSThread isMainThread]) return "Tray glass must be installed on the main thread";
  if (@available(macOS 26.0, *)) {
    NSView *view = (__bridge NSView *)nativeView;
    NSWindow *window = view.window;
    NSView *host = window.contentView;
    if (!host) return "Tray window has no content view";
    NSView *previous = objc_getAssociatedObject(host, &moriTrayGlassKey);
    if (previous.superview == host) return NULL;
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
    NSGlassEffectView *glass = [[NSGlassEffectView alloc] initWithFrame:glassFrame];
    if (!glass) return "Failed to allocate NSGlassEffectView";
    glass.style = NSGlassEffectViewStyleRegular;
    glass.cornerRadius = radius + bleed;
    glass.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    window.opaque = NO;
    window.backgroundColor = NSColor.clearColor;
    [clip addSubview:glass];
    [host addSubview:clip positioned:NSWindowBelow relativeTo:nil];
    if (glass.superview != clip || clip.superview != host) return "Failed to attach NSGlassEffectView";
    objc_setAssociatedObject(host, &moriTrayGlassKey, clip, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    return NULL;
  }
  return "NSGlassEffectView requires macOS 26 or newer";
}

#import <AppKit/AppKit.h>
#import <objc/runtime.h>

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
    NSGlassEffectView *previous = objc_getAssociatedObject(host, &moriTrayGlassKey);
    if (previous.superview == host) return NULL;
    NSGlassEffectView *glass = [[NSGlassEffectView alloc] initWithFrame:host.bounds];
    if (!glass) return "Failed to allocate NSGlassEffectView";
    glass.style = NSGlassEffectViewStyleRegular;
    glass.cornerRadius = 28;
    glass.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    window.opaque = NO;
    window.backgroundColor = NSColor.clearColor;
    [host addSubview:glass positioned:NSWindowBelow relativeTo:nil];
    if (glass.superview != host) return "Failed to attach NSGlassEffectView";
    objc_setAssociatedObject(host, &moriTrayGlassKey, glass, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    return NULL;
  }
  return "NSGlassEffectView requires macOS 26 or newer";
}

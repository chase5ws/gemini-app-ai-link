import AppKit
import ApplicationServices

func emit(_ obj: [String: Any]) -> Never {
    let data = try! JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
    FileHandle.standardOutput.write(data)
    exit(0)
}
func die(_ code: String, _ message: String) -> Never { emit(["error": code, "message": message]) }

let args = CommandLine.arguments
guard args.count > 1,
      let req = (try? JSONSerialization.jsonObject(with: Data(args[1].utf8))) as? [String: Any],
      let op = req["op"] as? String
else { die("bad_request", "request must be JSON with op") }

guard AXIsProcessTrusted() else { die("not_trusted", "no accessibility permission") }
let bundle = req["bundle"] as? String ?? "com.google.GeminiMacOS"
guard let app = NSWorkspace.shared.runningApplications.first(where: {
    $0.bundleIdentifier == bundle || ($0.localizedName == "Gemini" && $0.activationPolicy == .regular)
}) else { die("not_running", "Gemini app is not running") }
let root = AXUIElementCreateApplication(app.processIdentifier)
AXUIElementSetMessagingTimeout(root, 5)

func attr(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
    var v: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
func str(_ e: AXUIElement, _ name: String) -> String {
    guard let v = attr(e, name) else { return "" }
    if let s = v as? String { return s }
    if let a = v as? NSAttributedString { return a.string }
    if let n = v as? NSNumber { return n.stringValue }
    return ""
}
func kids(_ e: AXUIElement) -> [AXUIElement] { attr(e, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
func windows() -> [AXUIElement] { attr(root, kAXWindowsAttribute) as? [AXUIElement] ?? [] }

func point(_ e: AXUIElement) -> CGPoint {
    var p = CGPoint.zero
    if let v = attr(e, kAXPositionAttribute) { AXValueGetValue(v as! AXValue, .cgPoint, &p) }
    return p
}
func size(_ e: AXUIElement) -> CGSize {
    var s = CGSize.zero
    if let v = attr(e, kAXSizeAttribute) { AXValueGetValue(v as! AXValue, .cgSize, &s) }
    return s
}

func mainWindow() -> AXUIElement {
    let all = windows()
    if let t = req["window"] as? String {
        if let w = all.first(where: { str($0, kAXTitleAttribute).range(of: t, options: .regularExpression) != nil }) { return w }
        die("no_window", "no window titled \(t)")
    }
    if let w = all.first(where: { str($0, kAXTitleAttribute).hasPrefix("Gemini") }) { return w }
    if let w = all.max(by: { size($0).width * size($0).height < size($1).width * size($1).height }) { return w }
    die("no_window", "Gemini has no window")
}

func node(_ e: AXUIElement, _ depth: Int) -> [String: Any] {
    var n: [String: Any] = ["d": depth, "role": str(e, kAXRoleAttribute)]
    for (key, name) in [("id", "AXIdentifier"), ("subrole", kAXSubroleAttribute),("title", kAXTitleAttribute), ("desc", kAXDescriptionAttribute),
                        ("help", kAXHelpAttribute), ("value", kAXValueAttribute), ("selected", kAXSelectedAttribute)] {
        let s = str(e, name)
        if !s.isEmpty { n[key] = s }
    }
    if let on = attr(e, kAXEnabledAttribute) as? Bool, !on { n["disabled"] = true }
    return n
}

var visited = 0
func walk(_ e: AXUIElement, _ depth: Int, _ visit: (AXUIElement, Int) -> Void) {
    visited += 1
    if depth > 60 || visited > 20000 { return }
    visit(e, depth)
    for k in kids(e) { walk(k, depth + 1, visit) }
}

func matches(_ e: AXUIElement, _ m: [String: String]) -> Bool {
    if let r = m["role"], str(e, kAXRoleAttribute) != r { return false }
    if let i = m["id"], str(e, "AXIdentifier") != i { return false }
    if let s = m["subrole"], str(e, kAXSubroleAttribute) != s { return false }
    if let v = m["value"], str(e, kAXValueAttribute) != v { return false }
    if let h = m["help"], !str(e, kAXHelpAttribute).hasPrefix(h) { return false }
    if let name = m["name"], str(e, kAXTitleAttribute) != name, str(e, kAXDescriptionAttribute) != name { return false }
    return true
}

func find(_ m: [String: String]) -> AXUIElement {
    var found: [AXUIElement] = []
    walk(mainWindow(), 0) { e, _ in if matches(e, m) { found.append(e) } }
    guard let e = (req["last"] as? Bool == true) ? found.last : found.first else { die("not_found", "no element matches \(m)") }
    return e
}

func screens() -> [[String: Double]] {
    let primary = NSScreen.screens.first?.frame.height ?? 0
    return NSScreen.screens.map { s in
        let v = s.visibleFrame
        return ["x": v.origin.x, "y": primary - v.origin.y - v.height, "w": v.width, "h": v.height]
    }
}

func windowInfo(_ w: AXUIElement) -> [String: Any] {
    let p = point(w), s = size(w)
    return ["title": str(w, kAXTitleAttribute), "x": p.x, "y": p.y, "w": s.width, "h": s.height]
}

func menuChildren(_ e: AXUIElement) -> [AXUIElement] {
    let c = kids(e)
    if c.count == 1, str(c[0], kAXRoleAttribute) == "AXMenu" { return kids(c[0]) }
    return c
}

func menuItem(_ path: [String]) -> AXUIElement {
    guard let bar = attr(root, kAXMenuBarAttribute) else { die("not_found", "no menu bar") }
    var cur = bar as! AXUIElement
    for name in path {
        let items = menuChildren(cur)
        guard let next = items.first(where: { str($0, kAXTitleAttribute) == name })
            ?? items.first(where: { str($0, kAXTitleAttribute).hasPrefix(name) })
        else { die("not_found", "no menu item \(name)") }
        cur = next
    }
    return cur
}

func press(_ e: AXUIElement) -> Never {
    if let on = attr(e, kAXEnabledAttribute) as? Bool, !on { die("disabled", "element is disabled") }
    let r = AXUIElementPerformAction(e, kAXPressAction as CFString)
    if r != .success { die("press_failed", "AXPress error \(r.rawValue)") }
    emit(["ok": true, "title": str(e, kAXTitleAttribute)])
}

switch op {
case "info":
    emit(["front": NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "",
          "screens": screens(), "windows": windows().map(windowInfo)])
case "tree":
    var out: [[String: Any]] = []
    walk(mainWindow(), 0) { e, d in out.append(node(e, d)) }
    emit(["nodes": out])
case "press":
    press(find(req["match"] as? [String: String] ?? [:]))
case "selectRow":
    var e = find(req["match"] as? [String: String] ?? [:])
    while str(e, kAXRoleAttribute) != "AXRow" {
        guard let up = attr(e, kAXParentAttribute) else { die("not_found", "element is not inside a row") }
        e = up as! AXUIElement
    }
    let r = AXUIElementSetAttributeValue(e, kAXSelectedAttribute as CFString, kCFBooleanTrue)
    if r != .success { die("set_failed", "set AXSelected error \(r.rawValue)") }
    emit(["ok": true])
case "set":
    let e = find(req["match"] as? [String: String] ?? [:])
    let r = AXUIElementSetAttributeValue(e, kAXValueAttribute as CFString, (req["value"] as? String ?? "") as CFString)
    if r != .success { die("set_failed", "set AXValue error \(r.rawValue)") }
    emit(["value": str(e, kAXValueAttribute)])
case "position":
    let w = mainWindow()
    var p = CGPoint(x: req["x"] as? Double ?? 0, y: req["y"] as? Double ?? 0)
    let r = AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, AXValueCreate(.cgPoint, &p)!)
    if r != .success { die("set_failed", "set AXPosition error \(r.rawValue)") }
    emit(["window": windowInfo(w)])
case "menu":
    press(menuItem(req["path"] as? [String] ?? []))
case "menuList":
    let items = menuChildren(menuItem(req["path"] as? [String] ?? []))
    emit(["items": items.map { ["title": str($0, kAXTitleAttribute), "mark": str($0, "AXMenuItemMarkChar"),
                                "enabled": attr($0, kAXEnabledAttribute) as? Bool ?? true] as [String: Any] }])
default:
    die("bad_request", "unknown op \(op)")
}

import AppKit
import WebKit

let frameLimit = 262144
func quit(_ code: Int32 = 0) -> Never { exit(code) }
func log(_ text: String) { FileHandle.standardError.write(Data((text + "\n").utf8)) }
final class Panel: NSPanel {
    /// 平时永远不接键盘。只有投递气泡开着（要按 Esc、改字）、或在岛里搜对话时才短暂放开（页面发 key），用完当场收回。
    /// 面板是 nonactivating 的：接键盘也不会把整个应用带到前台
    var wantsKey = false
    override var canBecomeKey: Bool { wantsKey }
    override var canBecomeMain: Bool { false }
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}
final class Assets: NSObject, WKURLSchemeHandler {
    let root: URL
    let allowed: Set<String>
    init(root: URL) throws {
        self.root = root.resolvingSymlinksInPath()
        let data = try Data(contentsOf: root.appendingPathComponent("island-assets.json"))
        self.allowed = Set(try JSONDecoder().decode([String].self, from: data))
    }
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        do {
            guard let url = task.request.url, url.scheme == "eas-island", url.host == "local", task.request.httpMethod == "GET" else { throw NSError(domain:"assets",code:403) }
            let name = String(url.path.dropFirst())
            guard allowed.contains(name), !name.split(separator:"/").contains("..") else { throw NSError(domain:"assets",code:403) }
            let file = root.appendingPathComponent(name).resolvingSymlinksInPath()
            guard file.path.hasPrefix(root.path + "/") else { throw NSError(domain:"assets",code:403) }
            let data = try Data(contentsOf:file)
            let mime = ["html":"text/html","js":"text/javascript","css":"text/css","woff2":"font/woff2","svg":"image/svg+xml","png":"image/png"][file.pathExtension] ?? "application/octet-stream"
            task.didReceive(URLResponse(url:url,mimeType:mime,expectedContentLength:data.count,textEncodingName: mime.hasPrefix("text/") ? "utf-8" : nil))
            task.didReceive(data); task.didFinish()
        } catch { task.didFailWithError(error) }
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
/// 收系统拖放的网页视图（2026-12-21，拖文件进岛）。网页自己的拖放整套不用：它拿不到文件路径，截图浮窗这种「承诺文件」也接不住。
/// 路径只经 stdout 发给主进程，页面只知道「拖到哪了」。
final class DropWeb: WKWebView {
    static let kinds: [NSPasteboard.PasteboardType] = [.fileURL, .png, .tiff] + NSFilePromiseReceiver.readableDraggedTypes.map { NSPasteboard.PasteboardType($0) }
    weak var host: Host?
    /// WebKit 随时会登记它自己那一套类型：一律换成我们的
    override func registerForDraggedTypes(_ newTypes: [NSPasteboard.PasteboardType]) { super.registerForDraggedTypes(DropWeb.kinds) }
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { host?.dragMoved(sender) ?? [] }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { host?.dragMoved(sender) ?? [] }
    override func draggingExited(_ sender: NSDraggingInfo?) { host?.dragLeft() }
    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool { true }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool { host?.dragDropped(sender) ?? false }
    override func concludeDragOperation(_ sender: NSDraggingInfo?) {}
}
final class Host: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    let generation: String
    let panel: Panel
    let web: DropWeb
    let assets: Assets
    /// 岛展开着没有（页面每次 hold 都会经过这里，照它记）。只在展开着时才报「点了岛外面」
    var expanded = false
    var outsideMonitor: Any?
    /// 岛在窗口里占的那块（页面坐标：左上角原点，单位点；页面 reportHit 报来）。2026-11-27 起窗口固定成岛能长到的最大、
    /// 不再跟着岛挪（主进程 islandFrame.ts）—— 原来每挪一次窗口，网页都晚一两帧才按新尺寸画，旧画面贴在新窗口左上角。
    /// 透明的地方要让点击穿过去：鼠标在这块里才接，出了这块就交给底下的窗口（applyMouse）
    var hit: NSRect?
    /// 主进程要整窗点穿（进软件的那一下 markEnteringApp）
    var forcedIgnore = false
    /// 安静验收实例：全透明、不接鼠标、不报「点了外面」（主进程按 verifyQuiet.islandHidden 发来，宿主自己看不到环境变量）
    var hidden = false
    var moveMonitors: [Any] = []
    /// 主进程的投递阶段（drop 帧里的 stage / refused）：决定收不收手上这批、鼠标怎么放行
    var dropStage = "off"
    var dropRefused = false
    /// 文件此刻在岛上方
    var dragInside = false
    /// 这一趟拖的路径已经报过主进程了
    var dragPaths: [String]?
    var dragPoint: NSPoint?
    let promiseQueue = OperationQueue()
    /// 鼠标在岛上时的兜底轮询（十分之一秒一次）：万一系统没把移动事件送到这边，也能发现鼠标出去了、把点击放回给底下
    var insideTimer: Timer?
    init(root: URL, generation: String) throws {
        self.generation = generation
        assets = try Assets(root:root)
        panel = Panel(contentRect:NSRect(x:0,y:0,width:190,height:30),styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(assets,forURLScheme:"eas-island")
        let bridge = try String(contentsOf:Bundle.main.resourceURL!.appendingPathComponent("bridge.js"),encoding:.utf8)
        config.userContentController.addUserScript(WKUserScript(source:bridge,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        web = DropWeb(frame:NSRect(x:0,y:0,width:190,height:30),configuration:config)
        super.init()
        config.userContentController.add(self,name:"island")
        web.navigationDelegate = self
        web.host = self
        web.registerForDraggedTypes(DropWeb.kinds)
        web.setValue(false,forKey:"drawsBackground")
        panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = false
        panel.hidesOnDeactivate = false; 
        // 499，别再往上调（2026-12-21 手拖实测）：3 / 25 / 101 / 200 / 499 / 500 收得到系统拖放，501 和原来的 .screenSaver（1000）收不到
        panel.level = NSWindow.Level(rawValue: 499)
        panel.collectionBehavior = [.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
        panel.contentView = web
        web.autoresizingMask = [.width,.height]
        web.load(URLRequest(url:URL(string:"eas-island://local/island.html")!))
        // 点到岛以外（桌面、别的软件）就收起（2026-11-26 第二批：点岛本身不再收起，收起改靠点外面）。
        // 岛是不抢焦点的面板，自己收不到失焦，只能听全局的鼠标按下。全局监听只收得到发给**别的应用**的事件，
        // 点岛本身不会进来；收着的时候不往外报，免得系统里每一次点击都去打扰主进程。
        // 鼠标的全局监听不需要辅助功能权限（键盘才要）。
        // 隐身的验收岛不报：那是用户在自己的屏幕上点，和这颗看不见的岛无关，报了会把脚本正在验的展开态收掉
        outsideMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]) { [weak self] _ in
            guard let self, self.expanded, !self.hidden else { return }
            self.emit(["type": "outside"])
        }
        // 页面报来岛占哪块之前，整窗都让点击穿过去
        panel.ignoresMouseEvents = true
        let moves: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged]
        // 窗口在点穿时，鼠标在它上面移动的事件发给的是底下别的 app：全局监听看得到，鼠标一进岛就改成接
        if let g = NSEvent.addGlobalMonitorForEvents(matching: moves, handler: { [weak self] _ in self?.applyMouse() }) { moveMonitors.append(g) }
        // 窗口在接鼠标时，事件发给自己：本地监听先把这一下放过去（网页要看到鼠标离开岛、自己清掉悬停），下一拍再决定接不接
        if let l = NSEvent.addLocalMonitorForEvents(matching: moves.union([.leftMouseUp, .rightMouseUp, .otherMouseUp]), handler: { [weak self] e in
            DispatchQueue.main.async { self?.applyMouse() }
            return e
        }) { moveMonitors.append(l) }
    }
    /// 接不接鼠标：主进程要整窗点穿、隐身、鼠标不在岛占的那块里，都让点击穿过去给底下的窗口。
    /// 两种情况先不放（还接着，等下一次鼠标移动再算）：
    ///   · 按着键从岛上拖出去：抬起那一下要回到网页，不然按下的样子卡住；抬起后（本地监听看得到抬起）再算；
    ///   · `moved` 为假 —— 鼠标没动、是岛自己在光标底下变小了（命中区 / 窗口变化）：当场放的话网页收不到「鼠标离开」，
    ///     悬停卡在「还在岛上」，一路报到主进程的 pointerOnIsland，主窗口拿焦点时岛也不收。等鼠标下一次动，那一下先送到网页，
    ///     它自己清掉悬停，再切点穿。岛变大（鼠标落进去）、主进程要整窗点穿、隐身，都当场生效。
    func applyMouse(moved: Bool = true) {
        let f = panel.frame, m = NSEvent.mouseLocation
        let p = NSPoint(x: m.x - f.minX, y: f.maxY - m.y)
        // 有文件正拖着：岛周围放宽一圈就开始接，不然要等光标真压到那 30 点高的一条上，系统才知道这里能放
        let carrying = dropStage == "aware" || dropStage == "over"
        let inside = (carrying ? hit?.insetBy(dx: -24, dy: -18) : hit)?.contains(p) ?? false
        var ignore = forcedIgnore || hidden || !inside
        if ignore && !carrying && !forcedIgnore && !hidden && !panel.ignoresMouseEvents && (NSEvent.pressedMouseButtons != 0 || !moved) { ignore = false }
        if panel.ignoresMouseEvents != ignore { panel.ignoresMouseEvents = ignore }
        if ignore { insideTimer?.invalidate(); insideTimer = nil; timerLast = nil }
        else if insideTimer == nil {
            // 兜底轮询也照「鼠标动没动」算：没动就不放，理由同上
            let t = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in
                guard let self else { return }
                let now = NSEvent.mouseLocation
                let moved = self.timerLast.map { $0 != now } ?? false
                self.timerLast = now
                self.applyMouse(moved: moved)
            }
            RunLoop.main.add(t, forMode: .common)
            insideTimer = t
        }
    }
    /// 收不收：已经有一批在等着发、或主进程说了不收，就不接 —— 系统会让文件飞回原处
    var acceptsDrop: Bool { !dropRefused && ["off", "aware", "over"].contains(dropStage) }
    func toPage(_ channel: String, _ value: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: [channel, value]), let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.__islandReceive(..." + json + ")", completionHandler: nil)
    }
    func filePaths(_ board: NSPasteboard) -> [String] {
        let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        return urls.prefix(500).map { $0.path }
    }
    /// 访达的替身换成它指的原件（只在松手后做：要读文件，还在手上时读桌面 / 下载里的东西系统可能弹授权框）。
    /// 不弹窗、不为它去挂载磁盘；找不到原件就原样交出去，主进程认得出是替身、会说明不收
    func original(_ path: String) -> String {
        let url = URL(fileURLWithPath: path)
        guard (try? url.resourceValues(forKeys: [.isAliasFileKey]))?.isAliasFile == true else { return path }
        return (try? URL(resolvingAliasFileAt: url, options: [.withoutUI, .withoutMounting]))?.path ?? path
    }
    func dragMoved(_ s: NSDraggingInfo) -> NSDragOperation {
        let p = web.convert(s.draggingLocation, from: nil)
        let at = NSPoint(x: p.x, y: web.isFlipped ? p.y : web.bounds.height - p.y)
        // 窗口比岛大一圈：在透明处不算进岛
        guard let hit, hit.insetBy(dx: -24, dy: -18).contains(at) else { if dragInside { dragLeft() }; return [] }
        guard ["off", "aware", "over"].contains(dropStage) else { return [] }
        let first = !dragInside
        dragInside = true
        if dragPaths == nil {
            dragPaths = filePaths(s.draggingPasteboard)
            emit(["type": "files", "event": ["phase": "over", "paths": dragPaths!]])
        } else if first { emit(["type": "files", "event": ["phase": "over", "paths": dragPaths!]]) }
        if first || dragPoint != at {
            dragPoint = at
            toPage("drag", ["phase": first ? "enter" : "over", "x": at.x, "y": at.y])
        }
        return acceptsDrop ? .copy : []
    }
    func dragLeft() {
        guard dragInside else { return }
        dragInside = false; dragPaths = nil; dragPoint = nil
        emit(["type": "files", "event": ["phase": "leave"]])
        toPage("drag", ["phase": "leave"])
        applyMouse()
    }
    func dragDropped(_ s: NSDraggingInfo) -> Bool {
        let at = dragPoint ?? .zero
        dragInside = false; dragPaths = nil; dragPoint = nil
        guard acceptsDrop else { return false }
        let board = s.draggingPasteboard
        let paths = filePaths(board).map(original)
        if !paths.isEmpty {
            emit(["type": "files", "event": ["phase": "drop", "paths": paths]])
        } else {
            // 没有现成文件的（截图浮窗、照片、网页里的图）：写到临时目录，写完再报。目录由主进程收进暂存后删
            let dir = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("eas-island-drop-" + UUID().uuidString)
            guard (try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])) != nil else { return false }
            let receivers = board.readObjects(forClasses: [NSFilePromiseReceiver.self], options: nil) as? [NSFilePromiseReceiver] ?? []
            if !receivers.isEmpty { receivePromises(receivers, into: dir) }
            else if let png = imageData(board) {
                let f = DateFormatter(); f.dateFormat = "yyyyMMdd-HHmmss"
                let file = dir.appendingPathComponent("image-" + f.string(from: Date()) + ".png")
                guard (try? png.write(to: file)) != nil else { return false }
                emit(["type": "files", "event": ["phase": "drop", "paths": [file.path]]])
            } else { return false }
        }
        toPage("drag", ["phase": "drop", "x": at.x, "y": at.y])
        return true
    }
    func imageData(_ board: NSPasteboard) -> Data? {
        if let png = board.data(forType: .png) { return png }
        guard let tiff = board.data(forType: .tiff) else { return nil }
        return NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])
    }
    func receivePromises(_ receivers: [NSFilePromiseReceiver], into dir: URL) {
        emit(["type": "files", "event": ["phase": "drop", "paths": [String](), "pending": true]])
        var left = receivers.reduce(0) { $0 + max(1, $1.fileTypes.count) }
        var got: [String] = []
        var done = false
        let finish: () -> Void = { [weak self] in
            guard !done else { return }
            done = true
            let event: [String: Any] = got.isEmpty ? ["phase": "failed"] : ["phase": "received", "paths": got]
            self?.emit(["type": "files", "event": event])
        }
        for r in receivers {
            r.receivePromisedFiles(atDestination: dir, options: [:], operationQueue: promiseQueue) { url, error in
                DispatchQueue.main.async {
                    if error == nil { got.append(url.path) }
                    left -= 1
                    if left <= 0 { finish() }
                }
            }
        }
        // 对方写得太久 / 不回话：有几个算几个
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { finish() }
    }
    /// 接 / 还键盘。还的时候要先让出 key 再重新摆到最前，不然键盘停在这块面板上
    func takeKey(_ on: Bool) {
        guard panel.wantsKey != on else { return }
        panel.wantsKey = on
        if on { if !hidden { panel.makeKey(); panel.makeFirstResponder(web) } }
        else if panel.isKeyWindow { panel.orderOut(nil); panel.orderFrontRegardless() }
    }
    /// 兜底轮询上一拍看到的光标位置
    var timerLast: NSPoint?
    func emit(_ fields: [String:Any]) {
        var value=fields; value["v"]=1; value["generation"]=generation
        // isValidJSONObject 先挡：data(withJSONObject:) 遇到非 JSON 值抛的是 ObjC 异常，try? 接不住
        guard JSONSerialization.isValidJSONObject(value), let data=try? JSONSerialization.data(withJSONObject:value), data.count<=frameLimit else { quit(2) }
        FileHandle.standardOutput.write(data); FileHandle.standardOutput.write(Data([10]))
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.scheme == "eas-island", message.frameInfo.request.url?.host == "local",
              let value=message.body as? [String:Any], let type=value["type"] as? String,
              ["ready","resize","hold","action","hit","drop","key"].contains(type) else { return }
        // 岛占的那块只给宿主自己用（切点穿），不转给主进程：协议里没有这个事件，转过去会被当成坏帧把宿主重启
        if type == "hit" {
            guard let x=value["x"] as? Double,let y=value["y"] as? Double,let w=value["w"] as? Double,let h=value["h"] as? Double,
                  [x,y,w,h].allSatisfy({$0.isFinite}),w>=0,h>=0 else { return }
            hit = NSRect(x:x,y:y,width:w,height:h)
            applyMouse(moved: false)
            return
        }
        if type == "key" { takeKey((value["value"] as? Bool) ?? false); return }
        if type == "hold" { expanded = (value["value"] as? Bool) ?? false }
        emit(value)
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        let url=action.request.url
        decisionHandler(action.targetFrame?.isMainFrame == true && url?.absoluteString == "eas-island://local/island.html" ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { log("web content terminated"); quit(3) }
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error){log("navigation failed");quit(3)}
    func receive(_ m:[String:Any]) {
        guard m["v"] as? Int == 1, m["generation"] as? String == generation, let type=m["type"] as? String else { quit(2) }
        switch type {
        case "close": panel.orderOut(nil); quit()
        case "show": panel.orderFrontRegardless()
        // 别直接改 panel.ignoresMouseEvents：它由 applyMouse 按「整窗点穿 / 隐身 / 鼠标在不在岛上」一起算
        case "ignoreMouse": guard let value=m["value"] as? Bool else {quit(2)}; forcedIgnore=value; applyMouse()
        case "hidden": guard let value=m["value"] as? Bool else {quit(2)}; hidden=value; panel.alphaValue = value ? 0 : 1; applyMouse()
        case "bounds":
            guard let x=m["x"] as? Double,let y=m["y"] as? Double,let w=m["width"] as? Double,let h=m["height"] as? Double,
                  [x,y,w,h].allSatisfy({$0.isFinite}),w>=18,w<=760,h>=16,h<=420 else {quit(2)}
            let top=NSScreen.screens.first?.frame.maxY ?? 0
            panel.setFrame(NSRect(x:x,y:top-y-h,width:w,height:h),display:true)
            applyMouse(moved: false)
        case "state","enter","leave","collapse","lang","drop","targets","voice","drag":
            let value=m["value"] ?? NSNull()
            if type == "drop", let v = value as? [String: Any] {
                dropStage = v["stage"] as? String ?? "off"
                dropRefused = v["refused"] != nil
                if dropStage == "off" { takeKey(false) }
                applyMouse(moved: false)
            }
            guard let data=try? JSONSerialization.data(withJSONObject:[type,value],options:[.fragmentsAllowed]),let json=String(data:data,encoding:.utf8) else {quit(2)}
            web.evaluateJavaScript("window.__islandReceive(..." + json + ")",completionHandler:nil)
        default: quit(2)
        }
    }
}

final class Watcher {
    let parent: pid_t
    let generation: String
    var last: Bool?
    /// 用户在别的软件 / 桌面上拖着文件（2026-12-21）：岛据此探出来。只看「拖放剪贴板」的类型，不读里面的内容
    var dragging = false
    var dragCount = NSPasteboard(name: .drag).changeCount
    var monitors: [Any] = []
    init(parent: pid_t, generation: String) { self.parent = parent; self.generation = generation }
    func say(_ type: String, _ v: Bool) {
        let value: [String: Any] = ["v": 1, "generation": generation, "type": type, "value": v]
        guard let data = try? JSONSerialization.data(withJSONObject: value) else { quit(2) }
        FileHandle.standardOutput.write(data); FileHandle.standardOutput.write(Data([10]))
    }
    /// 按下时记住拖放剪贴板的版本，拖动中它变了、里面有文件 / 图片 = 拖起了东西；抬起 = 放下。鼠标监听不要辅助功能权限
    func watchDrag() {
        let on = { (mask: NSEvent.EventTypeMask, fn: @escaping () -> Void) in
            if let m = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: { _ in fn() }) { self.monitors.append(m) }
        }
        on(.leftMouseDown) { [weak self] in self?.dragCount = NSPasteboard(name: .drag).changeCount }
        on(.leftMouseDragged) { [weak self] in
            guard let self, !self.dragging else { return }
            let board = NSPasteboard(name: .drag)
            guard board.changeCount != self.dragCount else { return }
            self.dragCount = board.changeCount
            guard board.availableType(from: DropWeb.kinds) != nil else { return }
            self.dragging = true
            self.say("drag", true)
        }
        on(.leftMouseUp) { [weak self] in self?.endDrag() }
    }
    func endDrag() {
        guard dragging else { return }
        dragging = false
        say("drag", false)
    }
    /// nil = 这一次量不到（系统没给窗口列表），不报、等下一次
    func onScreen() -> Bool? {
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        let screens = NSScreen.screens.map { $0.frame }
        // 窗口列表是主屏左上角原点、y 向下；NSScreen 是左下角原点、y 向上：翻一下再判断和哪块屏相交
        let top = NSScreen.screens.first?.frame.maxY ?? 0
        for w in list {
            guard (w[kCGWindowOwnerPID as String] as? Int32) == parent, (w[kCGWindowLayer as String] as? Int) == 0 else { continue }
            if let a = w[kCGWindowAlpha as String] as? Double, a <= 0.01 { continue }
            guard let b = w[kCGWindowBounds as String] as? [String: Any], let r = CGRect(dictionaryRepresentation: b as CFDictionary),
                  r.width >= 40, r.height >= 40 else { continue }
            let flipped = CGRect(x: r.minX, y: top - r.maxY, width: r.width, height: r.height)
            if screens.contains(where: { $0.intersects(flipped) }) { return true }
        }
        return false
    }
    func check() {
        guard let v = onScreen(), v != last else { return }
        last = v
        say("visible", v)
    }
    /// 切桌面的动画、窗口最小化的动画要一会儿才落定：当场查一次，再隔两拍各补一次
    func soon() {
        check()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in self?.check() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in self?.check() }
    }
}

if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "--watch" {
    guard let parent = Int32(CommandLine.arguments[2]), parent > 1, getppid() == parent else { quit(2) }
    let watchApp = NSApplication.shared
    // 不进 Dock、永不激活：它没有任何窗口，只听系统通知
    watchApp.setActivationPolicy(.prohibited)
    let watcher = Watcher(parent: parent, generation: CommandLine.arguments[3])
    let center = NSWorkspace.shared.notificationCenter
    for name in [NSWorkspace.activeSpaceDidChangeNotification, NSWorkspace.didActivateApplicationNotification,
                 NSWorkspace.didDeactivateApplicationNotification, NSWorkspace.didHideApplicationNotification,
                 NSWorkspace.didUnhideApplicationNotification] {
        center.addObserver(forName: name, object: nil, queue: .main) { _ in watcher.soon() }
    }
    // 兜底：最小化 / 还原 / 关窗不一定有工作区通知，每秒复查一次（只在结果变了才报，主进程那边没有额外开销）
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
        if getppid() != parent { quit() }
        watcher.check()
        // 抬起那一下没收到（按 Esc 取消拖动、事件被别的软件吃掉）：键已经不按着就算放下
        if NSEvent.pressedMouseButtons & 1 == 0 { watcher.endDrag() }
    }
    watcher.check()
    watcher.watchDrag()
    // 主进程关掉管道（停侦测 / 退出）就跟着退
    DispatchQueue.global().async {
        while !FileHandle.standardInput.availableData.isEmpty {}
        DispatchQueue.main.async { quit() }
    }
    watchApp.run()
}

guard CommandLine.arguments.count == 4, let parent=Int32(CommandLine.arguments[1]), parent>1, getppid()==parent else {quit(2)}
let app=NSApplication.shared
app.setActivationPolicy(.accessory)
let host:Host
do { host=try Host(root:URL(fileURLWithPath:CommandLine.arguments[2]),generation:CommandLine.arguments[3]) } catch {log("host assets unavailable");quit(2)}
Timer.scheduledTimer(withTimeInterval:1,repeats:true){_ in if getppid() != parent {quit()} }
DispatchQueue.global().async {
    var buffer=Data()
    while true {
        let data=FileHandle.standardInput.availableData
        if data.isEmpty { DispatchQueue.main.async {quit(buffer.isEmpty ? 0 : 2)};return }
        for byte in data {
            if byte == 10 {
                guard let message=(try? JSONSerialization.jsonObject(with:buffer)) as? [String:Any] else {DispatchQueue.main.async {quit(2)};return}
                buffer.removeAll(keepingCapacity:true)
                DispatchQueue.main.async {host.receive(message)}
            } else { buffer.append(byte);if buffer.count>frameLimit {DispatchQueue.main.async {quit(2)};return} }
        }
    }
}
app.run()

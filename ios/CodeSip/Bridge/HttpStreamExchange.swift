import Foundation

// Streams one HTTP request through URLSession and reports the response in
// bounded base64 chunks. Redirect responses are delivered, never followed.
final class HttpStreamExchange: NSObject, URLSessionDataDelegate {
    private let request: URLRequest
    private let responseLimit: Int
    private let totalTimeout: TimeInterval
    private let redirectIsError: Bool
    private let statusRangeIsError: Bool
    private let mapError: (Error) -> String
    private let onResponse: (Int, String) -> Void
    private let onData: (Data) -> Void
    private let onEnd: () -> Void
    private let onError: (String) -> Void
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var timeoutWork: DispatchWorkItem?
    private var totalBytes = 0
    private var finished = false

    init(request: URLRequest, responseLimit: Int, totalTimeout: TimeInterval,
         requestTimeout: TimeInterval, resourceTimeout: TimeInterval,
         redirectIsError: Bool, statusRangeIsError: Bool,
         mapError: @escaping (Error) -> String,
         onResponse: @escaping (Int, String) -> Void,
         onData: @escaping (Data) -> Void,
         onEnd: @escaping () -> Void,
         onError: @escaping (String) -> Void) {
        self.request = request
        self.responseLimit = responseLimit
        self.totalTimeout = totalTimeout
        self.redirectIsError = redirectIsError
        self.statusRangeIsError = statusRangeIsError
        self.mapError = mapError
        self.onResponse = onResponse
        self.onData = onData
        self.onEnd = onEnd
        self.onError = onError
        super.init()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCache = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.timeoutIntervalForRequest = requestTimeout
        configuration.timeoutIntervalForResource = resourceTimeout
        session = URLSession(configuration: configuration, delegate: self,
                             delegateQueue: OperationQueue.main)
    }

    func start() {
        let work = DispatchWorkItem { [weak self] in self?.fail("timeout") }
        timeoutWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + totalTimeout, execute: work)
        let task = session?.dataTask(with: request)
        self.task = task
        task?.resume()
    }

    func cancel() {
        guard !finished else { return }
        finished = true
        timeoutWork?.cancel()
        timeoutWork = nil
        task?.cancel()
        session?.invalidateAndCancel()
        session = nil
    }

    private func fail(_ code: String) {
        guard !finished else { return }
        finished = true
        timeoutWork?.cancel()
        timeoutWork = nil
        task?.cancel()
        session?.invalidateAndCancel()
        session = nil
        onError(code)
    }

    private func succeed() {
        guard !finished else { return }
        finished = true
        timeoutWork?.cancel()
        timeoutWork = nil
        session?.finishTasksAndInvalidate()
        session = nil
        onEnd()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask,
                    didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard !finished else {
            completionHandler(.cancel)
            return
        }
        guard let http = response as? HTTPURLResponse else {
            fail("network")
            completionHandler(.cancel)
            return
        }
        let status = http.statusCode
        if status <= 0 {
            fail("network")
            completionHandler(.cancel)
            return
        }
        if redirectIsError && status >= 300 && status < 400 {
            fail("redirect")
            completionHandler(.cancel)
            return
        }
        if statusRangeIsError && (status < 200 || status > 599) {
            fail("network")
            completionHandler(.cancel)
            return
        }
        let contentType = String((http.value(forHTTPHeaderField: "Content-Type") ?? "").prefix(200))
        onResponse(status, contentType)
        if finished {
            completionHandler(.cancel)
            return
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard !finished, !data.isEmpty else { return }
        totalBytes += data.count
        if totalBytes > responseLimit {
            fail("too_large")
            return
        }
        var offset = 0
        while offset < data.count && !finished {
            let end = min(offset + 32768, data.count)
            onData(data.subdata(in: offset..<end))
            offset = end
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    didCompleteWithError error: Error?) {
        guard !finished else { return }
        if let error {
            fail(mapError(error))
        } else {
            succeed()
        }
    }
}

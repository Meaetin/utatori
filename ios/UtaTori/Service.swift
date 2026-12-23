import Foundation

extension Notification.Name {
    static let sessionExpired = Notification.Name("UtaTori.sessionExpired")
}

struct ServiceError: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

struct Service {
    static let origin: URL = {
        var components = URLComponents()
        components.scheme = "https"
        components.host = Bundle.main.object(forInfoDictionaryKey: "UtaToriWorkerHost") as? String
        if let host = components.host, !host.isEmpty, let url = components.url { return url }
        return URL(string: "https://utatori.example.invalid")!
    }()
    let session: URLSession

    init(session: URLSession = .shared) { self.session = session }

    func get<T: Decodable>(_ path: String, _ query: [String: String] = [:]) async throws -> T {
        let url = Self.origin.appending(path: "api/" + path)
            .appending(queryItems: query.map { URLQueryItem(name: $0.key, value: $0.value) })
        return try await send(URLRequest(url: url))
    }

    func post<T: Decodable>(_ path: String, _ body: some Encodable) async throws -> T {
        var request = URLRequest(url: Self.origin.appending(path: "api/" + path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(Self.origin.absoluteString, forHTTPHeaderField: "Origin")
        request.httpBody = try JSONEncoder().encode(body)
        return try await send(request)
    }

    private struct Failure: Decodable { let error: String }

    private func send<T: Decodable>(_ request: URLRequest) async throws -> T {
        let (data, response) = try await session.data(for: request)
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        let decoder = JSONDecoder()
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 401 && request.url?.lastPathComponent != "login" {
                await MainActor.run { NotificationCenter.default.post(name: .sessionExpired, object: nil) }
            }
            let reason = try? decoder.decode(Failure.self, from: data)
            throw ServiceError(status: http.statusCode, message: reason?.error ?? "Couldn’t reach UtaTori. Please try again.")
        }
        return try decoder.decode(T.self, from: data)
    }
}

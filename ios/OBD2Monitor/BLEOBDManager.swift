import CoreBluetooth
import Foundation

struct DiscoveredBLEDevice {
    let mode: String
    let address: String
    let name: String
    let rssi: Int?
    let likely_obd: Bool
}

@MainActor
final class BLEOBDManager: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate, OBDTransport {
    static let candidateServices: [CBUUID] = [
        CBUUID(string: "0000FFF0-0000-1000-8000-00805F9B34FB"),
        CBUUID(string: "0000FFE0-0000-1000-8000-00805F9B34FB"),
        CBUUID(string: "000018F0-0000-1000-8000-00805F9B34FB"),
        CBUUID(string: "E7810A71-73AE-499D-8C15-FAA9AEF0C3F2"),
        CBUUID(string: "49535343-FE7D-4AE5-8FA9-9FAFD205E455"),
    ]

    var onUnexpectedDisconnect: ((String) -> Void)?

    private var central: CBCentralManager!
    private var peripherals: [String: CBPeripheral] = [:]
    private var rssiMap: [String: Int] = [:]
    private var advServicesMap: [String: Set<CBUUID>] = [:]
    private var activePeripheral: CBPeripheral?
    private var writeChar: CBCharacteristic?
    private var notifyChar: CBCharacteristic?
    private var pendingServiceDiscoveries = 0
    private var candidateWriteChar: CBCharacteristic?
    private var candidateNotifyChar: CBCharacteristic?
    private var fallbackWriteChar: CBCharacteristic?
    private var fallbackNotifyChar: CBCharacteristic?

    private var connectCont: CheckedContinuation<Void, Error>?
    private var connectTimer: DispatchSourceTimer?
    private var cmdCont: CheckedContinuation<String, Error>?
    private var cmdTimer: DispatchSourceTimer?
    private var cmdQueueWaiters: [CheckedContinuation<Void, Never>] = []
    private var isCmdInFlight = false
    private var rxBuffer = Data()

    override init() {
        super.init()
        central = CBCentralManager(delegate: self, queue: .main)
    }

    func scanDevices(timeout: TimeInterval = 3.0) async -> ([DiscoveredBLEDevice], String?) {
        for _ in 0..<40 {
            if central.state != .unknown && central.state != .resetting { break }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        guard central.state == .poweredOn else {
            return ([], "Bluetooth is not ready (state: \(central.state.rawValue)). Check Settings > Privacy > Bluetooth.")
        }

        peripherals.removeAll()
        rssiMap.removeAll()
        advServicesMap.removeAll()

        let connected = central.retrieveConnectedPeripherals(withServices: Self.candidateServices)
        for p in connected {
            peripherals[p.identifier.uuidString] = p
        }

        central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        try? await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
        central.stopScan()

        var list: [DiscoveredBLEDevice] = []
        for (id, p) in peripherals {
            let name = p.name ?? "BLE (\(id.prefix(8)))"
            let lower = name.lowercased()
            let advUuids = advServicesMap[id] ?? []
            let matchesSvc = !advUuids.isDisjoint(with: Self.candidateServices)
            let matchesName = ["obd", "elm", "modaxe", "vlink", "v-link", "viecar", "konnwei"].contains { lower.contains($0) }
            let likely = matchesSvc || matchesName || connected.contains(where: { $0.identifier == p.identifier })
            if p.name == nil && !likely { continue }
            list.append(DiscoveredBLEDevice(
                mode: "ble",
                address: id,
                name: name,
                rssi: rssiMap[id],
                likely_obd: likely
            ))
        }
        list.sort { ($0.likely_obd ? 0 : 1, -($0.rssi ?? -100)) < ($1.likely_obd ? 0 : 1, -($1.rssi ?? -100)) }
        return (list, nil)
    }

    func connect(address: String, timeout: TimeInterval = 12.0) async throws {
        disconnect()
        guard central.state == .poweredOn else {
            throw NSError(domain: "BLEOBD", code: 1, userInfo: [NSLocalizedDescriptionKey: "Bluetooth is off or unauthorized"])
        }

        var target = peripherals[address]
        if target == nil, let uuid = UUID(uuidString: address) {
            target = central.retrievePeripherals(withIdentifiers: [uuid]).first
        }
        guard let peripheral = target else {
            throw NSError(domain: "BLEOBD", code: 2, userInfo: [NSLocalizedDescriptionKey: "BLE device not found. Tap Scan first."])
        }

        activePeripheral = peripheral
        peripheral.delegate = self
        pendingServiceDiscoveries = 0
        candidateWriteChar = nil
        candidateNotifyChar = nil
        fallbackWriteChar = nil
        fallbackNotifyChar = nil

        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            self.connectCont = cont
            let timer = DispatchSource.makeTimerSource(queue: .main)
            timer.schedule(deadline: .now() + timeout)
            timer.setEventHandler { [weak self] in
                guard let self else { return }
                self.finishConnect(with: .failure(NSError(domain: "BLEOBD", code: 8, userInfo: [NSLocalizedDescriptionKey: "BLE connection timed out"])))
                self.disconnect()
            }
            self.connectTimer = timer
            timer.resume()
            self.central.connect(peripheral, options: nil)
        }
    }

    func disconnect() {
        finishConnect(with: .failure(NSError(domain: "BLEOBD", code: 9, userInfo: [NSLocalizedDescriptionKey: "Connection cancelled"])))
        finishCmd(with: .failure(NSError(domain: "BLEOBD", code: 9, userInfo: [NSLocalizedDescriptionKey: "Disconnected"])))
        if let p = activePeripheral {
            if let nc = notifyChar, p.state == .connected {
                p.setNotifyValue(false, for: nc)
            }
            central.cancelPeripheralConnection(p)
        }
        activePeripheral = nil
        writeChar = nil
        notifyChar = nil
    }

    func sendCommand(_ cmd: String, timeout: TimeInterval = 2.0) async throws -> String {
        if isCmdInFlight {
            await withCheckedContinuation { (waiter: CheckedContinuation<Void, Never>) in
                cmdQueueWaiters.append(waiter)
            }
        } else {
            isCmdInFlight = true
        }
        defer {
            if !cmdQueueWaiters.isEmpty {
                let next = cmdQueueWaiters.removeFirst()
                next.resume()
            } else {
                isCmdInFlight = false
            }
        }

        try Task.checkCancellation()

        guard let p = activePeripheral, let wc = writeChar, p.state == .connected else {
            throw NSError(domain: "BLEOBD", code: 3, userInfo: [NSLocalizedDescriptionKey: "BLE device is not connected"])
        }
        guard let payload = (cmd.trimmingCharacters(in: .whitespacesAndNewlines) + "\r").data(using: .ascii) else {
            throw NSError(domain: "BLEOBD", code: 10, userInfo: [NSLocalizedDescriptionKey: "Command contains non-ASCII characters"])
        }

        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (cont: CheckedContinuation<String, Error>) in
                if Task.isCancelled {
                    cont.resume(throwing: CancellationError())
                    return
                }
                self.rxBuffer.removeAll()
                self.cmdCont = cont

                let timer = DispatchSource.makeTimerSource(queue: .main)
                timer.schedule(deadline: .now() + timeout)
                timer.setEventHandler { [weak self] in
                    guard let self else { return }
                    let partial = Self.decodeRX(self.rxBuffer)
                    let msg = partial.isEmpty
                        ? "OBD2 command '\(cmd)' timed out"
                        : "OBD2 command '\(cmd)' timed out (partial: \(partial))"
                    self.finishCmd(with: .failure(NSError(domain: "BLEOBD", code: 11, userInfo: [NSLocalizedDescriptionKey: msg])))
                }
                self.cmdTimer = timer
                timer.resume()

                let writeType: CBCharacteristicWriteType = wc.properties.contains(.write) ? .withResponse : .withoutResponse
                p.writeValue(payload, for: wc, type: writeType)
            }
        } onCancel: {
            Task { @MainActor [weak self] in
                self?.finishCmd(with: .failure(CancellationError()))
            }
        }
    }

    private static func decodeRX(_ data: Data) -> String {
        String(decoding: data.filter { $0 < 0x80 }, as: UTF8.self)
            .replacingOccurrences(of: ">", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func finishConnect(with result: Result<Void, Error>) {
        connectTimer?.cancel()
        connectTimer = nil
        guard let cont = connectCont else { return }
        connectCont = nil
        cont.resume(with: result)
    }

    private func finishCmd(with result: Result<String, Error>) {
        cmdTimer?.cancel()
        cmdTimer = nil
        guard let cont = cmdCont else { return }
        cmdCont = nil
        cont.resume(with: result)
    }

    // MARK: - CBCentralManagerDelegate
    nonisolated func centralManagerDidUpdateState(_ central: CBCentralManager) {}

    nonisolated func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let id = peripheral.identifier.uuidString
        let uuids = Set((advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID]) ?? [])
        let rssiVal = RSSI.intValue
        Task { @MainActor in
            self.peripherals[id] = peripheral
            self.rssiMap[id] = rssiVal
            if !uuids.isEmpty {
                self.advServicesMap[id, default: []].formUnion(uuids)
            }
        }
    }

    nonisolated func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        Task { @MainActor in
            guard peripheral == self.activePeripheral else { return }
            peripheral.discoverServices(nil)
        }
    }

    nonisolated func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        Task { @MainActor in
            guard peripheral == self.activePeripheral else { return }
            self.activePeripheral = nil
            self.finishConnect(with: .failure(error ?? NSError(domain: "BLEOBD", code: 4, userInfo: [NSLocalizedDescriptionKey: "Failed to connect"])))
        }
    }

    nonisolated func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        Task { @MainActor in
            guard peripheral == self.activePeripheral else { return }
            let wasConnecting = (self.connectCont != nil)
            self.activePeripheral = nil
            self.writeChar = nil
            self.notifyChar = nil
            let msg = error?.localizedDescription ?? "BLE device disconnected"
            self.finishConnect(with: .failure(error ?? NSError(domain: "BLEOBD", code: 5, userInfo: [NSLocalizedDescriptionKey: msg])))
            self.finishCmd(with: .failure(error ?? NSError(domain: "BLEOBD", code: 5, userInfo: [NSLocalizedDescriptionKey: msg])))
            if !wasConnecting {
                self.onUnexpectedDisconnect?(msg)
            }
        }
    }

    // MARK: - CBPeripheralDelegate
    nonisolated func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        Task { @MainActor in
            guard peripheral == self.activePeripheral else { return }
            if let error {
                self.finishConnect(with: .failure(error))
                return
            }
            guard let services = peripheral.services, !services.isEmpty else {
                self.finishConnect(with: .failure(NSError(domain: "BLEOBD", code: 6, userInfo: [NSLocalizedDescriptionKey: "No BLE services found"])))
                return
            }
            self.pendingServiceDiscoveries = services.count
            for s in services {
                peripheral.discoverCharacteristics(nil, for: s)
            }
        }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        Task { @MainActor in
            guard peripheral == self.activePeripheral else { return }
            if error == nil {
                let svcMatch = Self.candidateServices.contains(service.uuid)
                for ch in service.characteristics ?? [] {
                    let canNotify = ch.properties.contains(.notify) || ch.properties.contains(.indicate)
                    let canWrite = ch.properties.contains(.write) || ch.properties.contains(.writeWithoutResponse)
                    if svcMatch {
                        if canNotify && self.candidateNotifyChar == nil { self.candidateNotifyChar = ch }
                        if canWrite && self.candidateWriteChar == nil { self.candidateWriteChar = ch }
                    } else {
                        let uuidStr = service.uuid.uuidString.uppercased()
                        if uuidStr != "180F" && uuidStr != "1804" {
                            if canNotify && self.fallbackNotifyChar == nil { self.fallbackNotifyChar = ch }
                            if canWrite && self.fallbackWriteChar == nil { self.fallbackWriteChar = ch }
                        }
                    }
                }
            }

            self.pendingServiceDiscoveries -= 1
            if self.pendingServiceDiscoveries <= 0 {
                self.notifyChar = self.candidateNotifyChar ?? self.fallbackNotifyChar
                self.writeChar = self.candidateWriteChar ?? self.fallbackWriteChar
                if let nc = self.notifyChar, self.writeChar != nil {
                    peripheral.setNotifyValue(true, for: nc)
                } else {
                    let errMsg = error?.localizedDescription ?? "Could not find OBD2 UART characteristics"
                    self.finishConnect(with: .failure(NSError(domain: "BLEOBD", code: 7, userInfo: [NSLocalizedDescriptionKey: errMsg])))
                }
            }
        }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        Task { @MainActor in
            guard peripheral == self.activePeripheral else { return }
            if let error {
                self.finishConnect(with: .failure(error))
            } else {
                self.finishConnect(with: .success(()))
            }
        }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard let data = characteristic.value else { return }
        Task { @MainActor in
            guard peripheral == self.activePeripheral else { return }
            self.rxBuffer.append(data)
            if self.rxBuffer.contains(0x3E) { // '>'
                let str = Self.decodeRX(self.rxBuffer)
                self.finishCmd(with: .success(str))
            }
        }
    }
}

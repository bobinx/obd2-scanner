import CoreBluetooth
import Foundation

struct DiscoveredBLEDevice: Codable {
    let mode: String
    let address: String
    let name: String
    let rssi: Int?
    let likely_obd: Bool
}

final class BLEOBDManager: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    static let candidateServices: [CBUUID] = [
        CBUUID(string: "0000FFF0-0000-1000-8000-00805F9B34FB"),
        CBUUID(string: "0000FFE0-0000-1000-8000-00805F9B34FB"),
        CBUUID(string: "000018F0-0000-1000-8000-00805F9B34FB"),
        CBUUID(string: "E7810A71-73AE-499D-8C15-FAA9AEF0C3F2"),
        CBUUID(string: "49535343-FE7D-4AE5-8FA9-9FAFD205E455"),
    ]

    private var central: CBCentralManager!
    private var peripherals: [String: CBPeripheral] = [:]
    private var rssiMap: [String: Int] = [:]
    private var activePeripheral: CBPeripheral?
    private var writeChar: CBCharacteristic?
    private var notifyChar: CBCharacteristic?

    private var connectCont: CheckedContinuation<Void, Error>?
    private var cmdCont: CheckedContinuation<String, Error>?
    private var rxBuffer = Data()
    private var cmdTimer: DispatchSourceTimer?

    override init() {
        super.init()
        central = CBCentralManager(delegate: self, queue: .main)
    }

    func scanDevices(timeout: TimeInterval = 3.0) async -> ([DiscoveredBLEDevice], String?) {
        if central.state != .poweredOn {
            try? await Task.sleep(nanoseconds: 400_000_000)
        }
        guard central.state == .poweredOn else {
            return ([], "Bluetooth is not powered on (state: \(central.state.rawValue))")
        }

        peripherals.removeAll()
        rssiMap.removeAll()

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
            let likely = lower.contains("obd") || lower.contains("elm") || lower.contains("modaxe") || lower.contains("vlink") || lower.contains("viecar") || connected.contains(where: { $0.identifier == p.identifier })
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

    func connect(address: String) async throws {
        disconnect()
        guard central.state == .poweredOn else {
            throw NSError(domain: "BLEOBD", code: 1, userInfo: [NSLocalizedDescriptionKey: "Bluetooth is off"])
        }

        var target = peripherals[address]
        if target == nil, let uuid = UUID(uuidString: address) {
            target = central.retrievePeripherals(withIdentifiers: [uuid]).first
        }
        guard let peripheral = target else {
            throw NSError(domain: "BLEOBD", code: 2, userInfo: [NSLocalizedDescriptionKey: "BLE device not found: \(address)"])
        }

        activePeripheral = peripheral
        peripheral.delegate = self

        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            self.connectCont = cont
            self.central.connect(peripheral, options: nil)
        }
    }

    func disconnect() {
        cmdTimer?.cancel()
        cmdTimer = nil
        if let p = activePeripheral {
            central.cancelPeripheralConnection(p)
        }
        activePeripheral = nil
        writeChar = nil
        notifyChar = nil
    }

    func sendCommand(_ cmd: String, timeout: TimeInterval = 2.0) async throws -> String {
        guard let p = activePeripheral, let wc = writeChar, p.state == .connected else {
            throw NSError(domain: "BLEOBD", code: 3, userInfo: [NSLocalizedDescriptionKey: "BLE device is not connected"])
        }
        let payload = (cmd.trimmingCharacters(in: .whitespacesAndNewlines) + "\r").data(using: .ascii)!
        return try await withCheckedThrowingContinuation { (cont: CheckedContinuation<String, Error>) in
            self.rxBuffer.removeAll()
            self.cmdCont = cont

            let timer = DispatchSource.makeTimerSource(queue: .main)
            timer.schedule(deadline: .now() + timeout)
            timer.setEventHandler { [weak self] in
                guard let self else { return }
                let str = String(data: self.rxBuffer, encoding: .ascii)?
                    .replacingOccurrences(of: ">", with: "")
                    .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                self.finishCmd(with: .success(str))
            }
            self.cmdTimer = timer
            timer.resume()

            let writeType: CBCharacteristicWriteType = wc.properties.contains(.write) ? .withResponse : .withoutResponse
            p.writeValue(payload, for: wc, type: writeType)
        }
    }

    private func finishCmd(with result: Result<String, Error>) {
        cmdTimer?.cancel()
        cmdTimer = nil
        guard let cont = cmdCont else { return }
        cmdCont = nil
        cont.resume(with: result)
    }

    // MARK: - CBCentralManagerDelegate
    func centralManagerDidUpdateState(_ central: CBCentralManager) {}

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let id = peripheral.identifier.uuidString
        peripherals[id] = peripheral
        rssiMap[id] = RSSI.intValue
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.discoverServices(nil)
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        connectCont?.resume(throwing: error ?? NSError(domain: "BLEOBD", code: 4, userInfo: [NSLocalizedDescriptionKey: "Failed to connect"]))
        connectCont = nil
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        finishCmd(with: .failure(error ?? NSError(domain: "BLEOBD", code: 5, userInfo: [NSLocalizedDescriptionKey: "BLE disconnected"])))
    }

    // MARK: - CBPeripheralDelegate
    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        if let error {
            connectCont?.resume(throwing: error)
            connectCont = nil
            return
        }
        guard let services = peripheral.services, !services.isEmpty else {
            connectCont?.resume(throwing: NSError(domain: "BLEOBD", code: 6, userInfo: [NSLocalizedDescriptionKey: "No BLE services found"]))
            connectCont = nil
            return
        }
        for s in services {
            peripheral.discoverCharacteristics(nil, for: s)
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        let svcMatch = Self.candidateServices.contains(service.uuid)
        for ch in service.characteristics ?? [] {
            if (ch.properties.contains(.notify) || ch.properties.contains(.indicate)) && (svcMatch || notifyChar == nil) {
                notifyChar = ch
            }
            if (ch.properties.contains(.write) || ch.properties.contains(.writeWithoutResponse)) && (svcMatch || writeChar == nil) {
                writeChar = ch
            }
        }
        if let nc = notifyChar, writeChar != nil, let cont = connectCont {
            connectCont = nil
            peripheral.setNotifyValue(true, for: nc)
            cont.resume()
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard let data = characteristic.value else { return }
        rxBuffer.append(data)
        if rxBuffer.contains(0x3E) { // '>'
            let str = String(data: rxBuffer, encoding: .ascii)?
                .replacingOccurrences(of: ">", with: "")
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            finishCmd(with: .success(str))
        }
    }
}

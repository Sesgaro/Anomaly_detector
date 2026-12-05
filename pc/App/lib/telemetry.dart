import 'dart:async';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/foundation.dart';
import 'protocol.dart';

class TrendPoint {
  final double uptimeSec;
  final double audioScore;

  const TrendPoint(this.uptimeSec, this.audioScore);
}

/// Solo escucha a la placa: estado 5005, detector 5006, haz 5007 y crudos 5009.
class TelemetryController {
  static const int beamBufferSize = RaymodConst.beamSamples * 4;
  static const int maxTrendPoints = 120;
  static const ports = [RaymodPorts.status, RaymodPorts.window, RaymodPorts.beam, RaymodPorts.scope];

  final Float32List beamBuffer = Float32List(beamBufferSize);
  int beamWriteIndex = 0;

  final waveformTick = ValueNotifier<int>(0);
  final beamDbfs = ValueNotifier<double>(-120.0);
  final lostBeamBlocks = ValueNotifier<int>(0);
  final latestStatus = ValueNotifier<StatusPacket?>(null);
  final latestWindow = ValueNotifier<WindowPacket?>(null);
  final scopeFrame = ValueNotifier<List<Float32List>?>(null);
  final trend = ValueNotifier<List<TrendPoint>>([]);
  /// Puertos con datos en los últimos 2 s
  final linksUp = ValueNotifier<Set<int>>({});

  /// Cada bloque del haz (número, muestras) para grabar y escuchar
  final List<void Function(int seq, Int16List samples)> beamListeners = [];

  final List<RawDatagramSocket> _socks = [];
  final _scope = ScopeAssembler();
  final Map<int, DateTime> _lastAt = {};
  Timer? _renderTimer;
  int? _lastBeamSeq;
  DateTime _lastTrendPush = DateTime.fromMillisecondsSinceEpoch(0);

  Future<void> start() async {
    for (final p in ports) {
      final s = await _bindUdp(p);
      if (s != null) _socks.add(s);
    }
    _renderTimer = Timer.periodic(const Duration(milliseconds: 33), (_) {
      final now = DateTime.now();
      final up = {
        for (final p in ports)
          if (now.difference(_lastAt[p] ?? DateTime(0)).inMilliseconds < 2000) p
      };
      if (!setEquals(up, linksUp.value)) linksUp.value = up;
      waveformTick.value++;
    });
  }

  Future<RawDatagramSocket?> _bindUdp(int port) async {
    try {
      final socket = await RawDatagramSocket.bind(InternetAddress.anyIPv4, port,
          reuseAddress: true, reusePort: true);
      socket.broadcastEnabled = true;
      socket.listen((event) {
        if (event != RawSocketEvent.read) return;
        final dg = socket.receive();
        if (dg != null && _handle(port, dg.data)) _lastAt[port] = DateTime.now();
      });
      return socket;
    } catch (e) {
      debugPrint('Error abriendo UDP $port: $e');
      return null;
    }
  }

  bool _handle(int port, Uint8List d) {
    switch (port) {
      case RaymodPorts.status:
        final st = parseStatusPacket(d);
        if (st == null) return false;
        latestStatus.value = st;
        final now = DateTime.now();
        if (st.audioScore != null && now.difference(_lastTrendPush).inMilliseconds >= 250) {
          _lastTrendPush = now;
          final list = [...trend.value, TrendPoint(st.uptimeSec, st.audioScore!)];
          if (list.length > maxTrendPoints) list.removeAt(0);
          trend.value = list;
        }
        return true;
      case RaymodPorts.window:
        final w = parseWindowPacket(d);
        if (w == null) return false;
        latestWindow.value = w;
        return true;
      case RaymodPorts.beam:
        return _handleBeam(d);
      case RaymodPorts.scope:
        if (!_scope.feed(d)) return false;
        scopeFrame.value = _scope.frame;
        return true;
    }
    return false;
  }

  bool _handleBeam(Uint8List bytes) {
    final pkt = parseBeamPacket(bytes);
    if (pkt == null) return false;
    final l = _lastBeamSeq;
    if (l != null) {
      if (pkt.seq <= l && pkt.seq >= l - 8) return true;
      if (pkt.seq > l + 1) lostBeamBlocks.value += pkt.seq - l - 1;
    }
    _lastBeamSeq = pkt.seq;
    beamDbfs.value = pkt.dbfs;
    for (int i = 0; i < pkt.samples.length; i++) {
      beamBuffer[beamWriteIndex] = pkt.samples[i] / 32768.0;
      beamWriteIndex = (beamWriteIndex + 1) % beamBufferSize;
    }
    for (final f in beamListeners) {
      f(pkt.seq, pkt.samples);
    }
    return true;
  }

  /// Las últimas n muestras del haz, de la más vieja a la más nueva
  List<double> lastBeam(int n) =>
      [for (int i = 0; i < n; i++) beamBuffer[(beamWriteIndex - n + i) % beamBufferSize]];

  void resetLostCounter() => lostBeamBlocks.value = 0;

  void dispose() {
    _renderTimer?.cancel();
    for (final s in _socks) {
      s.close();
    }
  }
}

// src/components/ServerUrlConfig.tsx
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import {
  discoverWorkingServerBaseUrl,
  getSyncServerBaseUrl,
  probeServerHealth,
  setSavedServerBaseUrl,
} from '../utils/network';

interface ServerUrlConfigProps {
  onUrlChange?: (url: string) => void;
  onConnected?: () => void;
}

export default function ServerUrlConfig({ onUrlChange, onConnected }: ServerUrlConfigProps) {
  const [expanded, setExpanded] = useState(false);
  const [testing, setTesting] = useState(false);
  const [serverUrl, setServerUrl] = useState(getSyncServerBaseUrl());
  const [statusText, setStatusText] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    discoverWorkingServerBaseUrl(true)
      .then((url) => {
        if (!mounted) return;
        setServerUrl(url);
        onUrlChange?.(url);
        return probeServerHealth(url, 3000);
      })
      .then((res) => {
        if (!mounted || !res) return;
        setStatusText(res.ok ? `✅ Connected (${res.latencyMs}ms)` : `⚠️ ${res.error || 'Unreachable'}`);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const handleSave = async () => {
    const trimmed = serverUrl.trim();
    if (!trimmed.startsWith('http')) {
      return Alert.alert('Invalid URL', 'Server URL must start with http:// or https://');
    }
    setTesting(true);
    try {
      const check = await probeServerHealth(trimmed, 4000);
      const saved = await setSavedServerBaseUrl(trimmed);
      setServerUrl(saved);
      onUrlChange?.(saved);
      onConnected?.();
      if (check.ok) {
        setStatusText(`✅ Connected (${check.latencyMs}ms)`);
        setExpanded(false);
        Alert.alert('Connected', `Backend reachable (${check.latencyMs}ms):\n${saved}`);
      } else {
        setStatusText(`❌ ${check.error || 'Unreachable'}`);
        Alert.alert('Saved (Offline)', `Saved:\n${saved}\n\nCheck failed: ${check.error || 'Unreachable'}`);
      }
    } finally {
      setTesting(false);
    }
  };

  const handleAutoDetect = async () => {
    setTesting(true);
    setStatusText('Checking LAN & Tunnel...');
    try {
      await setSavedServerBaseUrl('');
      const best = await discoverWorkingServerBaseUrl(true);
      setServerUrl(best);
      onUrlChange?.(best);
      const check = await probeServerHealth(best, 3500);
      onConnected?.();
      setStatusText(check.ok ? `✅ Auto (${check.latencyMs}ms)` : `❌ ${check.error || 'Unreachable'}`);
    } finally {
      setTesting(false);
    }
  };

  return (
    <View>
      <TouchableOpacity onPress={() => setExpanded((s) => !s)} style={styles.toggle}>
        <Text style={styles.toggleText}>
          ⚙️ {serverUrl.replace(/^https?:\/\//, '').slice(0, 26)} {statusText ? `• ${statusText}` : ''}
        </Text>
      </TouchableOpacity>

      {expanded && (
        <View style={styles.box}>
          <Text style={styles.label}>Backend Server URL</Text>
          <TextInput
            value={serverUrl}
            onChangeText={setServerUrl}
            placeholder="http://10.23.68.70:5000"
            placeholderTextColor="#4b5563"
            autoCapitalize="none"
            style={styles.input}
          />
          <View style={styles.actions}>
            <TouchableOpacity onPress={handleSave} disabled={testing} style={[styles.btn, { flex: 1 }]}>
              <Text style={styles.btnText}>{testing ? 'Testing...' : 'Save & Test'}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleAutoDetect} disabled={testing} style={[styles.btn, styles.autoBtn]}>
              <Text style={[styles.btnText, { color: '#34d399' }]}>Auto-Detect</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: { alignSelf: 'flex-end', marginBottom: 14, marginTop: -2 },
  toggleText: { color: '#94a3b8', fontSize: 11 },
  box: {
    backgroundColor: 'rgba(0,0,0,0.35)',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    marginBottom: 16,
  },
  label: { color: '#94a3b8', fontSize: 13, fontWeight: '600', marginBottom: 8 },
  input: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#f1f5f9',
    fontSize: 14,
    marginBottom: 8,
  },
  actions: { flexDirection: 'row', gap: 8 },
  btn: {
    backgroundColor: 'rgba(59,130,246,0.2)',
    borderColor: 'rgba(59,130,246,0.5)',
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  autoBtn: { backgroundColor: 'rgba(16,185,129,0.18)', borderColor: 'rgba(16,185,129,0.5)' },
  btnText: { color: '#60a5fa', fontWeight: '700', fontSize: 13 },
});

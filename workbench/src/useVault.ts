import { useEffect, useRef, useState } from 'react';
import { Vault } from './vault';

export function useVault() {
  const [unlocked, setUnlocked] = useState(false);
  const vaultRef = useRef<Vault | null>(null);
  if (!vaultRef.current) vaultRef.current = new Vault(setUnlocked);
  const vault = vaultRef.current;

  useEffect(() => {
    const touch = () => vault.touch();
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    return () => {
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
      vault.lock();
    };
  }, [vault]);

  return { vault, unlocked };
}

#!/usr/bin/env bash
set -euo pipefail
# Apenas numa máquina Linux destinada à defesa. Monta uma exportação NFS real no host.
# AVISO: NÃO executar no Mac; necessita privilégios de administrador no Linux.
sudo apt-get update
sudo apt-get install -y nfs-kernel-server nfs-common
sudo mkdir -p /srv/global-scale-audit /mnt/global-scale-audit
sudo chown 65534:65534 /srv/global-scale-audit
sudo chmod 0770 /srv/global-scale-audit
if ! grep -q '^/srv/global-scale-audit ' /etc/exports;then echo '/srv/global-scale-audit 127.0.0.1(rw,sync,no_subtree_check)' | sudo tee -a /etc/exports;fi
sudo exportfs -ra
sudo systemctl restart nfs-kernel-server
mountpoint -q /mnt/global-scale-audit || sudo mount -t nfs -o vers=4 localhost:/srv/global-scale-audit /mnt/global-scale-audit
findmnt /mnt/global-scale-audit
cat <<'OUT'
NFS montado no cliente local. Para o perfil Docker, ajusta no .env:
GSS_AUDIT_DIR=/mnt/global-scale-audit
Depois corre ./scripts/start-lab.sh.
OUT

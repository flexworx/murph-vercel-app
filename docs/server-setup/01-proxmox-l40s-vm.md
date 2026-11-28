# Guide 1: Build the voice app server on the R7625 (Proxmox + NVIDIA L40S)

**What you'll end up with:** an Ubuntu virtual machine called `murph-voice` that has the L40S GPU, Docker and Tailscale installed. Your laptop and phone can reach it privately from anywhere.

**Time:** about 1 to 2 hours, most of it waiting for installs.

**How to use this guide**
- Do the steps in order. Grey boxes are commands: copy the whole box, paste it, and press Enter.
- At each ✅ **Checkpoint**, compare what you see. If it doesn't match, stop and send me a screenshot. Don't guess.
- Never paste a password or key into the chat with Claude.

---

## Part 0: Before you start (5 minutes)

1. **Does anything else run on the R7625?** Part A reboots the server, which restarts **every** virtual machine on it. If other VMs matter, pick a quiet time.
2. **Is the L40S already in use?** In Proxmox, click each existing VM → **Hardware**. If any VM lists a **PCI Device** with "NVIDIA", tell me before continuing. A GPU can belong to only one running VM.
3. **Take a backup of anything important** on the server: click the VM → **Backup** → **Backup now**.

---

## Part A: Get the Proxmox host ready to share the GPU

### A1. Check two BIOS settings (only if Part A3 fails)
Skip this for now. Come back here only if the A3 checkpoint fails.

In the R7625's iDRAC (its remote management page) → **Configuration → BIOS Settings**:
- **Processor Settings** → *Virtualization Technology* = **Enabled**, and *IOMMU Support* = **Enabled**
- **Integrated Devices** → *Memory Mapped I/O above 4GB* = **Enabled**, and *SR-IOV Global Enable* = **Enabled**

Apply, then reboot.

### A2. Open the Proxmox shell
1. Open the Proxmox web page (it looks like `https://<server-address>:8006`) and log in as `root`.
2. In the left-hand list, click your server (the "node", under *Datacenter*).
3. Click **>_ Shell** at the top right. A black command window opens.

### A3. Confirm the server can share devices
```bash
dmesg | grep -i -e "AMD-Vi" -e "IOMMU" | head -5
```
✅ **Checkpoint:** you see at least one line containing `AMD-Vi` **and** `enabled` (for example `AMD-Vi: Interrupt remapping enabled`).
- If a line says **`disabled`**, stop and send me a screenshot of that output plus this command's output: `cat /proc/cmdline`
- If nothing prints, do A1 first.

### A4. Find the GPU's ID
```bash
lspci -nn | grep -i nvidia
```
✅ **Checkpoint:** one or two lines appear, similar to:
```
41:00.0 3D controller [0302]: NVIDIA Corporation AD102GL [L40S] [10de:26b9]
```
Write down two things from **your** output (yours may differ from the example):
- the **slot** at the start, for example `41:00.0`
- the **ID** in the last brackets, for example `10de:26b9`

⚠️ **Stop and send me a screenshot if you see more than one NVIDIA card**, meaning lines whose numbers before the dot differ (for example `41:00.0` and `c1:00.0`). The next step switches off the NVIDIA driver for the whole server, and that would break a second card the server uses for itself.

### A5. Reserve the GPU for virtual machines
First, check whether this server already reserves other devices for VMs:
```bash
if [ -e /etc/modprobe.d/vfio.conf ] || [ -L /etc/modprobe.d/vfio.conf ]; then
  echo "Existing vfio.conf: stop and ask for help."
  cat /etc/modprobe.d/vfio.conf || echo "Could not read vfio.conf."
else
  echo "no existing vfio.conf"
fi
```
✅ **Checkpoint:** it prints exactly `no existing vfio.conf`. If it prints **anything else**, stop and send me a screenshot. The next command would overwrite that file and could break another VM.

Replace `10de:26b9` with **your ID** from A4, then paste:
```bash
GPU_ID=10de:26b9
printf "vfio\nvfio_iommu_type1\nvfio_pci\n" >> /etc/modules
echo "options vfio-pci ids=$GPU_ID" > /etc/modprobe.d/vfio.conf
printf "blacklist nouveau\nblacklist nvidia\nblacklist nvidiafb\n" > /etc/modprobe.d/blacklist-gpu.conf
update-initramfs -u -k all
```
Wait for the prompt to come back, which takes up to a minute. Then reboot the server:
```bash
reboot
```

### A6. Check the GPU is reserved
After about 3 to 5 minutes, log back in and open **>_ Shell** again. Replace `41:00.0` with **your slot**:
```bash
lspci -nnk -s 41:00.0
```
✅ **Checkpoint:** the output includes `Kernel driver in use: vfio-pci`.

### A7. Check nothing else is tied to the GPU
A GPU can be grouped with other devices, and the VM can only take the GPU if those devices are free too. Replace `41:00.0` with **your slot**:
```bash
GPU_SLOT=41:00.0
case $GPU_SLOT in *:*:*) DEV=$GPU_SLOT ;; *) DEV=0000:$GPU_SLOT ;; esac
for d in /sys/bus/pci/devices/$DEV/iommu_group/devices/*; do lspci -nnk -s ${d##*/}; echo; done
```
(Your slot may be written with an extra `0000:` at the front, for example `0000:41:00.0`. Either form works.)
✅ **Checkpoint:** each device listed is one of these:
- the NVIDIA card at your slot, showing `Kernel driver in use: vfio-pci`, or
- a **PCI bridge** showing `Kernel driver in use: pcieport`, or showing no "Kernel driver in use" line at all. A bridge with **any other** driver counts as "anything else" below.

If anything else appears, such as a network card, a disk controller or a USB controller, **stop and send me a screenshot**. Don't continue to Part B.

---

## Part B: Create the virtual machine

### B1. Download Ubuntu onto the server
1. On your computer, go to **ubuntu.com/download/server** and right-click the **Ubuntu 24.04 LTS** download → **Copy link**.
2. In Proxmox, in the left-hand list, expand your server → click **local** → **ISO Images** → **Download from URL**.
3. Paste the link → click **Query URL** → **Download**. Wait for "TASK OK", then close that window.

### B2. Create the VM
Click **Create VM** (blue button, top right). Go through the tabs:

| Tab | Setting | Value |
|---|---|---|
| General | Name | `murph-voice` |
| OS | ISO image | the Ubuntu file you just downloaded |
| System | Machine | **q35** |
| System | BIOS | **OVMF (UEFI)** |
| System | EFI Storage | `local-lvm` (or your main storage) |
| System | **Pre-Enroll keys** | **Untick** (this turns off Secure Boot, which would block the NVIDIA driver) |
| System | Qemu Agent | **Tick** |
| Disks | Disk size | **250** GB |
| Disks | Discard | **Tick** |
| CPU | Cores | **16** |
| CPU | Type | **host** |
| Memory | Memory (MiB) | **65536** (64 GB) |
| Memory | Ballooning Device | **Untick**: click *Advanced* to see it. It must be off when a GPU is attached. |
| Network | Model | VirtIO (the default) |

On **Confirm**, make sure **Start after created** is **unticked**, then click **Finish**.

> If the server has less free memory than this, 32 GB (32768) and 8 cores still work. Tell me which you chose.

### B3. Attach the GPU
1. Click the new VM `murph-voice` → **Hardware** → **Add** → **PCI Device**.
2. Choose **Raw Device** → in **Device**, pick the NVIDIA L40S.
3. Tick **All Functions**. Click **Advanced** and tick **ROM-Bar** and **PCI-Express**. Leave **Primary GPU** unticked.
4. Click **Add**.

### B4. Install Ubuntu
1. Click **Start** (top right), then **Console**.
2. Follow the installer and accept the defaults, **except**:
   - **Profile:** your name, server name `murph-voice`, a username, and a strong password. Save the password in your password manager.
   - **SSH:** tick **Install OpenSSH server**.
   - **Featured snaps:** tick nothing.
3. When it says **Reboot Now**, press Enter. If it says "remove installation medium", just press Enter again.

✅ **Checkpoint:** the console shows `murph-voice login:`. Log in with the username and password you just made.

---

## Part C: Set up the VM

Type these in the VM's **Console**, one box at a time. When it asks for a password, it means your Ubuntu password (nothing shows as you type; that's normal).

### C1. Update and add the Proxmox helper
```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y qemu-guest-agent
sudo systemctl enable --now qemu-guest-agent
```

### C2. Install the NVIDIA driver
```bash
sudo ubuntu-drivers install
sudo reboot
```
Log back in after the reboot, then:
```bash
nvidia-smi
```
✅ **Checkpoint:** a table appears showing **NVIDIA L40S** and about **46000MiB** of memory.

### C3. Install Docker (runs the voice engines)
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
```
Log out (`exit`) and log back in, so the change takes effect.

### C4. Let Docker use the GPU
```bash
curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | sudo gpg --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg
curl -s -L https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list | sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' | sudo tee /etc/apt/sources.list.d/nvidia-container-toolkit.list
sudo apt update && sudo apt install -y nvidia-container-toolkit
sudo nvidia-ctk runtime configure --runtime=docker
sudo systemctl restart docker
```
Test it:
```bash
docker run --rm --gpus all ubuntu nvidia-smi
```
✅ **Checkpoint:** the same L40S table as C2 appears, this time from inside Docker.

### C5. Install Tailscale (your private connection)
```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```
It prints a web link. Open that link on your computer and sign in. Make a free account if you don't have one, and use Google, Microsoft or GitHub.

Then install the **Tailscale** app on your **laptop** and **phone** and sign in with the **same account**.

✅ **Checkpoint:** in the Tailscale app on your phone, `murph-voice` appears in the device list as **Connected**.

### C6. Save a restore point
Back in Proxmox: click `murph-voice` → **Backup** → **Backup now** → **Backup**. If a later step goes wrong, we can return to this point.

---

## Done: tell Claude

Reply with:
1. "Server ready".
2. A screenshot of the `nvidia-smi` table from C4.
3. Which memory and CPU you chose in B2, if you changed them.

Don't send passwords or the Tailscale login link.

Next is **Guide 2**: installing the free voice engine (Kokoro), Whisper and Qwen, and sending you voice samples to pick from.

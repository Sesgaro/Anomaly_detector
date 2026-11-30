# Compila LwIP (núcleo IPv4 + UDP, sin RTOS: NO_SYS=1) y el driver del PHY
# LAN8742 del framework para el M4. Opciones en include/lwipopts.h.
import os

Import("env")
fw = env.PioPlatform().get_package_dir("framework-stm32cubeh7")
lwip = os.path.join(fw, "Middlewares", "Third_Party", "LwIP")
phy = os.path.join(fw, "Drivers", "BSP", "Components", "lan8742")
env.Append(CPPPATH=[os.path.join(lwip, "src", "include"), os.path.join(lwip, "system"), phy])
env.BuildSources(os.path.join("$BUILD_DIR", "LwIP"), os.path.join(lwip, "src"), src_filter=[
    "-<*>", "+<core/*.c>", "+<core/ipv4/*.c>", "+<netif/ethernet.c>",
])
env.BuildSources(os.path.join("$BUILD_DIR", "lan8742"), phy, src_filter=["-<*>", "+<lan8742.c>"])

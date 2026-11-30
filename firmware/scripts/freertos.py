# Compila el kernel de FreeRTOS del framework (Middlewares/Third_Party/FreeRTOS)
# para el M4 (port ARM_CM4F, heap_4). FreeRTOSConfig.h está en include/.
import os

Import("env")
src = os.path.join(env.PioPlatform().get_package_dir("framework-stm32cubeh7"),
                   "Middlewares", "Third_Party", "FreeRTOS", "Source")
port = os.path.join("portable", "GCC", "ARM_CM4F")
env.Append(CPPPATH=[os.path.join(src, "include"), os.path.join(src, port)])
env.BuildSources(os.path.join("$BUILD_DIR", "FreeRTOS"), src, src_filter=[
    "-<*>", "+<tasks.c>", "+<queue.c>", "+<list.c>",
    "+<%s/port.c>" % port, "+<portable/MemMang/heap_4.c>",
])

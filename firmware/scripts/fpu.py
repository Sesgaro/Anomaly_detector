# El builder de stm32cube solo pasa -mcpu: sin estas opciones los float se
# calculan por software. Se agregan a compilación y enlazado (bibliotecas de C
# con FPU). M7: FPU de doble precisión; M4: simple precisión.
Import("env")
cpu = env.BoardConfig().get("build.cpu")
fpu = ["-mfpu=fpv5-d16" if cpu == "cortex-m7" else "-mfpu=fpv4-sp-d16", "-mfloat-abi=hard"]
env.Append(CCFLAGS=fpu, LINKFLAGS=fpu, ASFLAGS=fpu, ASPPFLAGS=fpu)

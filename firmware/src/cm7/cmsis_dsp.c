/* CMSIS-DSP compilado desde el framework, solo con las tablas de las FFT de 2048 y 1024 */
#pragma GCC optimize("O3")

#define ARM_DSP_CONFIG_TABLES
#define ARM_FFT_ALLOW_TABLES
#define ARM_TABLE_TWIDDLECOEF_F32_1024
#define ARM_TABLE_BITREVIDX_FLT_1024
#define ARM_TABLE_TWIDDLECOEF_RFFT_F32_2048
#define ARM_TABLE_TWIDDLECOEF_F32_512            /* FFT real de 1024: log-mel (ae.c) */
#define ARM_TABLE_BITREVIDX_FLT_512
#define ARM_TABLE_TWIDDLECOEF_RFFT_F32_1024

#include "CommonTables/arm_common_tables.c"
#include "CommonTables/arm_const_structs.c"
#include "TransformFunctions/arm_bitreversal2.c"
#include "TransformFunctions/arm_cfft_radix8_f32.c"
#include "TransformFunctions/arm_cfft_f32.c"
#include "TransformFunctions/arm_cfft_init_f32.c"
#include "TransformFunctions/arm_rfft_fast_f32.c"
#include "TransformFunctions/arm_rfft_fast_init_f32.c"
#include "FilteringFunctions/arm_fir_decimate_f32.c"
#include "FilteringFunctions/arm_fir_decimate_init_f32.c"
#include "BasicMathFunctions/arm_mult_f32.c"
#include "StatisticsFunctions/arm_mean_f32.c"
#include "BasicMathFunctions/arm_add_f32.c"
#include "ComplexMathFunctions/arm_cmplx_mag_squared_f32.c"
#include "MatrixFunctions/arm_mat_vec_mult_f32.c"

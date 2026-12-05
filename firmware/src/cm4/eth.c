#include "eth.h"
#include "ipc.h"
#include "stm32h7xx_hal.h"
#include "FreeRTOS.h"
#include "task.h"
#include "lan8742.h"
#include "lwip/init.h"
#include "lwip/netif.h"
#include "lwip/udp.h"
#include "lwip/timeouts.h"
#include "lwip/etharp.h"
#include "netif/ethernet.h"
#include <string.h>

void log_printf(const char *fmt, ...);

/* El DMA no ve el alias 0x1000xxxx del M4: descriptores y buffers en SRAM2 (D2).
 * shortcut: dirección fija; si la RAM del M4 pasa de 128 KB hay que moverlo (se comprueba al iniciar). */
#define ETH_MEM   0x30020000u
#define BUF_LEN   1536u
typedef struct {
    ETH_DMADescTypeDef rx_desc[ETH_RX_DESC_CNT];
    ETH_DMADescTypeDef tx_desc[ETH_TX_DESC_CNT];
    uint8_t rx_buf[ETH_RX_DESC_CNT][BUF_LEN] __attribute__((aligned(32)));
    uint8_t tx_buf[BUF_LEN] __attribute__((aligned(32)));
} eth_mem_t;
#define MEM ((eth_mem_t *)ETH_MEM)

static ETH_HandleTypeDef heth;
static lan8742_Object_t phy;
static struct netif nif;
static struct udp_pcb *pcb;
static volatile bool link;
static volatile bool st_new;
static dl_status_t st_out;
static volatile bool win_new;
static an_packet_t win_out;
static unsigned rx_next;
static volatile uint32_t tx_ok, tx_err, tx_nobuf;
static uint32_t tx_fail_run;             /* envíos fallidos seguidos */
static char log_ring[4096];               /* log pendiente de enviar */
static volatile uint32_t log_wr, log_rd;

u32_t sys_now(void) { return HAL_GetTick(); }
bool eth_link_up(void) { return link; }
void eth_stats(uint32_t *ok, uint32_t *err, uint32_t *nobuf) { *ok = tx_ok; *err = tx_err; *nobuf = tx_nobuf; }

void eth_send_status(const dl_status_t *st)
{
    taskENTER_CRITICAL();
    st_out = *st;
    st_new = true;
    taskEXIT_CRITICAL();
}

void eth_send_window(const an_packet_t *w)
{
    taskENTER_CRITICAL();
    win_out = *w;
    win_new = true;
    taskEXIT_CRITICAL();
}

void eth_log(const char *s, unsigned n)
{
    taskENTER_CRITICAL();
    for (unsigned i = 0; i < n && log_wr - log_rd < sizeof(log_ring); i++)   /* lleno: se pierde */
        log_ring[log_wr++ % sizeof(log_ring)] = s[i];
    taskEXIT_CRITICAL();
}

/* --- PHY --- */
static int32_t phy_io_init(void) { return 0; }
static int32_t phy_rd(uint32_t a, uint32_t r, uint32_t *v)
{
    return HAL_ETH_ReadPHYRegister(&heth, a, r, v) == HAL_OK ? 0 : -1;
}
static int32_t phy_wr(uint32_t a, uint32_t r, uint32_t v)
{
    return HAL_ETH_WritePHYRegister(&heth, a, r, v) == HAL_OK ? 0 : -1;
}
static int32_t phy_tick(void) { return (int32_t)HAL_GetTick(); }

/* --- Recepción: un buffer por trama; LwIP recibe una copia --- */
void HAL_ETH_RxAllocateCallback(uint8_t **buff)
{
    *buff = MEM->rx_buf[rx_next];
    rx_next = (rx_next + 1) % ETH_RX_DESC_CNT;   /* se rellenan en orden de anillo */
}

void HAL_ETH_RxLinkCallback(void **start, void **end, uint8_t *buff, uint16_t len)
{
    struct pbuf *p = pbuf_alloc(PBUF_RAW, len, PBUF_POOL);
    if (!p)
        return;                                 /* sin memoria: se pierde la trama */
    pbuf_take(p, buff, len);
    if (*start)
        pbuf_cat((struct pbuf *)*start, p);
    else
        *start = p;
    *end = p;
}

/* --- Envío: se copia la cadena de pbuf al buffer del DMA y se espera --- */
static err_t low_output(struct netif *n, struct pbuf *p)
{
    (void)n;
    if (p->tot_len > BUF_LEN)
        return ERR_BUF;
    pbuf_copy_partial(p, MEM->tx_buf, p->tot_len, 0);
    ETH_BufferTypeDef b = { .buffer = MEM->tx_buf, .len = p->tot_len };
    ETH_TxPacketConfigTypeDef c = {0};
    c.Attributes = ETH_TX_PACKETS_FEATURES_CSUM | ETH_TX_PACKETS_FEATURES_CRCPAD;
    c.ChecksumCtrl = ETH_CHECKSUM_DISABLE;     /* LwIP calcula los checksums */
    c.CRCPadCtrl = ETH_CRC_PAD_INSERT;
    c.Length = p->tot_len;
    c.TxBuffer = &b;
    /* HAL_ETH_ReleaseTxPacket salta las entradas NULL sin descontar BuffersInUse, que crecía con
     * cada trama: a los ~9 min (~58k tramas) la liberación se comía todo el M4. El Transmit
     * bloqueante no copia pData (solo el _IT), así que la dirección se pone a mano. */
    heth.TxDescList.CurrentPacketAddress = (uint32_t *)MEM->tx_buf;
    HAL_StatusTypeDef r = HAL_ETH_Transmit(&heth, &c, 20);
    HAL_ETH_ReleaseTxPacket(&heth);
    if (r == HAL_OK) {
        tx_ok++;
        tx_fail_run = 0;
    } else {
        tx_err++;
        tx_fail_run++;
    }
    return r == HAL_OK ? ERR_OK : ERR_IF;
}

static err_t nif_init(struct netif *n)
{
    n->name[0] = 'e';
    n->name[1] = '0';
    n->output = etharp_output;
    n->linkoutput = low_output;
    n->mtu = 1500;
    n->hwaddr_len = 6;
    memcpy(n->hwaddr, heth.Init.MACAddr, 6);
    n->flags = NETIF_FLAG_BROADCAST | NETIF_FLAG_ETHARP;
    return ERR_OK;
}

static void pins_init(void)
{
    GPIO_InitTypeDef g = {0};
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_GPIOB_CLK_ENABLE();
    __HAL_RCC_GPIOC_CLK_ENABLE();
    __HAL_RCC_GPIOG_CLK_ENABLE();
    g.Mode = GPIO_MODE_AF_PP;
    g.Pull = GPIO_NOPULL;
    g.Speed = GPIO_SPEED_FREQ_HIGH;
    g.Alternate = GPIO_AF11_ETH;
    g.Pin = GPIO_PIN_1 | GPIO_PIN_2 | GPIO_PIN_7;      /* REF_CLK, MDIO, CRS_DV */
    HAL_GPIO_Init(GPIOA, &g);
    g.Pin = GPIO_PIN_13;                               /* TXD1 */
    HAL_GPIO_Init(GPIOB, &g);
    g.Pin = GPIO_PIN_1 | GPIO_PIN_4 | GPIO_PIN_5;      /* MDC, RXD0, RXD1 */
    HAL_GPIO_Init(GPIOC, &g);
    g.Pin = GPIO_PIN_11 | GPIO_PIN_13;                 /* TX_EN, TXD0 */
    HAL_GPIO_Init(GPIOG, &g);
}

static bool hw_init(void)
{
    extern char _end;                          /* fin de .bss del M4 (alias 0x1000xxxx) */
    if ((uint32_t)&_end - 0x10000000u > ETH_MEM - 0x30000000u) {
        log_printf("[ETH] la RAM del M4 invade la memoria del ETH, mover ETH_MEM\r\n");
        return false;
    }
    /* MAC local fija: el ID único del chip (0x1FF1E800) solo lo lee el M7 */
    static uint8_t mac[6] = { 0x02, 0x80, 0xE1, 0x52, 0x4D, 0x01 };

    pins_init();
    __HAL_RCC_SYSCFG_CLK_ENABLE();
    HAL_SYSCFG_ETHInterfaceSelect(SYSCFG_ETH_RMII);
    __HAL_RCC_ETH1MAC_CLK_ENABLE();
    __HAL_RCC_ETH1TX_CLK_ENABLE();
    __HAL_RCC_ETH1RX_CLK_ENABLE();

    memset(MEM, 0, sizeof(eth_mem_t));
    heth.Instance = ETH;
    heth.Init.MACAddr = mac;
    heth.Init.MediaInterface = HAL_ETH_RMII_MODE;
    heth.Init.RxDesc = MEM->rx_desc;
    heth.Init.TxDesc = MEM->tx_desc;
    heth.Init.RxBuffLen = BUF_LEN;
    if (HAL_ETH_Init(&heth) != HAL_OK) {
        static bool said;
        if (!said)
            log_printf("[ETH] fallo HAL_ETH_Init (¿falta el reloj de 50 MHz del PHY?), reintentando\r\n");
        said = true;
        return false;
    }
    lan8742_IOCtx_t io = { phy_io_init, phy_io_init, phy_wr, phy_rd, phy_tick };
    LAN8742_RegisterBusIO(&phy, &io);
    if (LAN8742_Init(&phy) != LAN8742_STATUS_OK) {
        static bool said;
        if (!said)
            log_printf("[ETH] el PHY LAN8742 no responde por MDIO, reintentando\r\n");
        said = true;
        return false;
    }
    /* Al encender en frío sin el ST-Link el PHY a veces no contesta por MDIO; LAN8742_Init "lo
     * encuentra" igual (lee 0x0000/0xFFFF) y el enlace parece arriba sin enviar nada. Un reset del
     * chip saca NRST y reinicia también al PHY (lo mismo que hacía el ST-Link al conectarse). */
    uint32_t id1 = 0;
    phy_rd(phy.DevAddr, 2, &id1);
    if (id1 != 0x0007u) {                         /* PHYID1 del LAN8742 */
        if (!(RCC_C2->RSR & (RCC_RSR_SFT1RSTF | RCC_RSR_SFT2RSTF)))   /* una sola vez por encendido */
            NVIC_SystemReset();
        log_printf("[ETH] el PHY no contesta (ID 0x%04lx) ni tras reiniciar la placa\r\n", id1);
        LAN8742_DeInit(&phy);
        return false;
    }
    if (RCC_C2->RSR & (RCC_RSR_SFT1RSTF | RCC_RSR_SFT2RSTF))
        log_printf("[ETH] arranque tras reset por software (¿el PHY no contestó al encender?)\r\n");
    return true;
}

/* Revisa el enlace del PHY y arranca o detiene el MAC */
static void link_poll(void)
{
    static int32_t last = -100;
    int32_t s = LAN8742_GetLinkState(&phy);
    bool up = s >= LAN8742_STATUS_100MBITS_FULLDUPLEX && s <= LAN8742_STATUS_10MBITS_HALFDUPLEX;
    if (tx_fail_run > 100) {   /* TX atascado (descriptores perdidos tras un corte): reiniciar el MAC */
        log_printf("[ETH] envío atascado, reiniciando el MAC\r\n");
        tx_fail_run = 0;
        last = -100;
    }
    if (s == last || (!up && !link))
        return;
    last = s;
    if (up) {
        /* Reinicio completo, no solo Stop/Start: si el enlace se cae con una trama en el DMA, el
         * descriptor queda tomado y el envío se suspende para siempre (pasó con los motores) */
        HAL_ETH_Stop(&heth);
        HAL_ETH_DeInit(&heth);
        memset(MEM->rx_desc, 0, sizeof MEM->rx_desc);
        memset(MEM->tx_desc, 0, sizeof MEM->tx_desc);
        rx_next = 0;
        if (HAL_ETH_Init(&heth) != HAL_OK) {
            last = -100;       /* sin reloj del PHY todavía: reintenta en 500 ms */
            return;
        }
        ETH_MACConfigTypeDef m;
        HAL_ETH_GetMACConfig(&heth, &m);
        m.DuplexMode = (s == LAN8742_STATUS_100MBITS_FULLDUPLEX || s == LAN8742_STATUS_10MBITS_FULLDUPLEX)
                       ? ETH_FULLDUPLEX_MODE : ETH_HALFDUPLEX_MODE;
        m.Speed = (s <= LAN8742_STATUS_100MBITS_HALFDUPLEX) ? ETH_SPEED_100M : ETH_SPEED_10M;
        HAL_ETH_SetMACConfig(&heth, &m);
        HAL_ETH_Start(&heth);
        netif_set_link_up(&nif);
        log_printf("[ETH] enlace %s Mbit/s %s | IP %s, UDP %d a la difusión\r\n",
                   m.Speed == ETH_SPEED_100M ? "100" : "10",
                   m.DuplexMode == ETH_FULLDUPLEX_MODE ? "full" : "half", ETH_IP, ETH_PORT);
    } else {
        HAL_ETH_Stop(&heth);
        netif_set_link_down(&nif);
        log_printf("[ETH] sin enlace (cable desconectado)\r\n");
    }
    link = up;
}

static void send_status(void)
{
    dl_status_t s;
    taskENTER_CRITICAL();
    bool fresh = st_new;
    s = st_out;
    st_new = false;
    taskEXIT_CRITICAL();
    if (!fresh || !link)
        return;
    uint8_t frame[DL_MAX_PAYLOAD + 8];
    size_t n = dl_encode(DL_MSG_STATUS, &s, sizeof(s), frame);
    struct pbuf *p = pbuf_alloc(PBUF_TRANSPORT, (u16_t)n, PBUF_RAM);
    if (!p)
        return;
    memcpy(p->payload, frame, n);
    udp_sendto(pcb, p, IP_ADDR_BROADCAST, ETH_PORT);
    pbuf_free(p);
}

static uint32_t beam_rd;

static void send_beam(void)
{
    if (IPC->magic != IPC_MAGIC)
        return;
    uint32_t wr = IPC_BEAM->wr;
    if (wr - beam_rd > IPC_BEAM_SLOTS)   /* atrasado: la PC ve el salto */
        beam_rd = wr - (wr < IPC_BEAM_SLOTS ? wr : IPC_BEAM_SLOTS);
    for (; link && beam_rd != wr; beam_rd++) {
        struct pbuf *p = pbuf_alloc(PBUF_TRANSPORT, 8 + 2 * IPC_BEAM_N, PBUF_RAM);
        if (!p) {
            tx_nobuf++;
            return;
        }
        uint32_t h[2] = {ETH_BEAM_MAGIC, beam_rd};
        static int16_t d[IPC_BEAM_N];       /* fuera de la pila */
        const volatile int16_t *src = IPC_BEAM->s[beam_rd % IPC_BEAM_SLOTS];
        for (int i = 0; i < IPC_BEAM_N; i++)
            d[i] = src[i];
        memcpy(p->payload, h, sizeof(h));   /* payload sin alinear */
        memcpy((uint8_t *)p->payload + sizeof(h), d, sizeof(d));
        if (IPC_BEAM->wr - beam_rd < IPC_BEAM_SLOTS)   /* no se sobrescribió al copiar */
            udp_sendto(pcb, p, IP_ADDR_BROADCAST, ETH_BEAM_PORT);
        pbuf_free(p);
    }
}

static void send_log(void)
{
    while (link && log_rd != log_wr) {
        uint32_t n = log_wr - log_rd;
        if (n > 1400)
            n = 1400;
        struct pbuf *p = pbuf_alloc(PBUF_TRANSPORT, (u16_t)n, PBUF_RAM);
        if (!p)
            return;
        for (uint32_t i = 0; i < n; i++)
            ((char *)p->payload)[i] = log_ring[(log_rd + i) % sizeof(log_ring)];
        log_rd += n;
        udp_sendto(pcb, p, IP_ADDR_BROADCAST, ETH_LOG_PORT);
        pbuf_free(p);
    }
}

typedef struct __attribute__((packed)) {
    char     magic[4];
    uint32_t block;
    uint8_t  chunk, chunks, doa_valid, pad;
    float    doa, conf;
} scope_hdr_t;

static uint32_t scope_raw[IPC_SCOPE_N][4];
static uint32_t scope_seq;

static void send_scope(void)
{
    uint32_t s0 = IPC_SCOPE->seq;
    if (!link || IPC->magic != IPC_MAGIC || (s0 & 1u) || s0 == scope_seq)
        return;
    __DMB();
    memcpy(scope_raw, (const void *)IPC_SCOPE->raw, sizeof(scope_raw));
    scope_hdr_t h = {{'M', 'I', 'C', 'S'}, IPC_SCOPE->block, 0, ETH_SCOPE_CHUNKS,
                     IPC_SCOPE->doa_valid, 0, IPC_SCOPE->doa_deg, IPC_SCOPE->conf};
    __DMB();
    if (IPC_SCOPE->seq != s0)
        return;                                  /* el M7 escribió en medio */
    scope_seq = s0;
    const uint32_t part = sizeof(scope_raw) / ETH_SCOPE_CHUNKS;
    for (h.chunk = 0; h.chunk < ETH_SCOPE_CHUNKS; h.chunk++) {
        struct pbuf *p = pbuf_alloc(PBUF_TRANSPORT, (u16_t)(sizeof(h) + part), PBUF_RAM);
        if (!p) {
            tx_nobuf++;
            return;
        }
        memcpy(p->payload, &h, sizeof(h));
        memcpy((uint8_t *)p->payload + sizeof(h), (uint8_t *)scope_raw + h.chunk * part, part);
        udp_sendto(pcb, p, IP_ADDR_BROADCAST, ETH_SCOPE_PORT);
        pbuf_free(p);
    }
}

static void send_window(void)
{
    an_packet_t w;
    taskENTER_CRITICAL();
    bool fresh = win_new;
    w = win_out;
    win_new = false;
    taskEXIT_CRITICAL();
    if (!fresh || !link)
        return;
    struct pbuf *p = pbuf_alloc(PBUF_TRANSPORT, sizeof(w), PBUF_RAM);
    if (!p)
        return;
    memcpy(p->payload, &w, sizeof(w));
    udp_sendto(pcb, p, IP_ADDR_BROADCAST, AN_PORT);
    pbuf_free(p);
}

void eth_task(void *arg)
{
    (void)arg;
    /* Al encender en frío el reloj de 50 MHz del PHY tarda y HAL_ETH_Init falla: reintentar.
     * Antes se rendía al primer intento y la red solo volvía con un reset (p. ej. al conectar el ST-Link). */
    unsigned tries = 1;
    while (!hw_init()) {
        vTaskDelay(pdMS_TO_TICKS(500));
        tries++;
    }
    ip4_addr_t ip, mask, gw;
    ip4addr_aton(ETH_IP, &ip);
    ip4addr_aton(ETH_NETMASK, &mask);
    ip4_addr_set_zero(&gw);
    lwip_init();
    netif_add(&nif, &ip, &mask, &gw, NULL, nif_init, ethernet_input);
    netif_set_default(&nif);
    netif_set_up(&nif);
    pcb = udp_new();
    ip_set_option(pcb, SOF_BROADCAST);
    log_printf("[ETH] MAC y PHY listos al intento %u\r\n", tries);

    uint32_t last_link = 0;
    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(2));
        if (HAL_GetTick() - last_link >= 500u) {
            last_link = HAL_GetTick();
            link_poll();
        }
        if (link) {
            void *p;
            while (HAL_ETH_ReadData(&heth, &p) == HAL_OK && p)
                if (nif.input((struct pbuf *)p, &nif) != ERR_OK)
                    pbuf_free((struct pbuf *)p);
        }
        send_status();
        send_window();
        send_beam();
        send_scope();
        send_log();
        sys_check_timeouts();
    }
}

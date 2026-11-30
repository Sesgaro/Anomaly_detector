#ifndef LWIPOPTS_H
#define LWIPOPTS_H

/* LwIP en el M4 sin RTOS (NO_SYS): solo la tarea "red" (src/cm4/eth.c) lo
 * llama. IPv4, ARP, ICMP (ping) y UDP; sin TCP ni DHCP (cable directo a la PC). */
#define NO_SYS                  1
#define SYS_LIGHTWEIGHT_PROT    0
#define LWIP_NETCONN            0
#define LWIP_SOCKET             0
#define LWIP_TCP                0
#define LWIP_UDP                1
#define LWIP_ICMP               1
#define LWIP_ARP                1
#define LWIP_DHCP               0
#define LWIP_IPV6               0
#define LWIP_SINGLE_NETIF       1
#define LWIP_STATS              0

#define MEM_ALIGNMENT           4
#define MEM_SIZE                (8 * 1024)
#define MEMP_NUM_PBUF           8
#define MEMP_NUM_UDP_PCB        2
#define PBUF_POOL_SIZE          8
#define PBUF_POOL_BUFSIZE       1536

#endif /* LWIPOPTS_H */

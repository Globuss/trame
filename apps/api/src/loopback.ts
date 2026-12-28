export function isLoopbackHost(address: string | undefined) {
  return address === '127.0.0.1' || address === '::1'
}

// Un socket IPv6 peut présenter le client IPv4 sous sa forme mappée.
// Cette représentation n'est pas une adresse d'écoute configurable.
export function isLoopbackPeer(address: string | undefined) {
  return isLoopbackHost(address) || address === '::ffff:127.0.0.1'
}

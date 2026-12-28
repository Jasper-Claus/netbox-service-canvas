Clusters and Kubernetes: see which namespaces and applications are affected when a node or a whole cluster fails.

## New

- **Kubernetes clusters from NetBox**: give a cluster a type such as *Kubernetes* or *OpenShift*. Its devices and VMs
  become nodes, those with a role such as *Control Plane* get a *CP* badge.
- **Applications can run in a cluster**: a new field *Cluster* for workloads without a fixed host.
- **Custom objects**: clusters, nodes and namespaces kept with the netbox-custom-objects plugin can be placed on the
  canvas. The types are recognised by name and relations.
- **Impact analysis**: one worker down means *degraded*, all workers or the cluster down means *down*. A control plane
  of three nodes survives the loss of one.
- **Add missing** pulls in the nodes and workloads; large groups of namespaces start collapsed in the assistant.

How to model it: [Kubernetes](https://github.com/Jasper-Claus/netbox-service-canvas/wiki/Kubernetes) in the wiki.

## Update

One new migration (`manage.py migrate` runs it). VMs in a cluster with a Kubernetes type now count as nodes instead of
guests; `"kubernetes_cluster_types": []` turns that off. With netbox-docker, rebuild the image
(`docker compose build --no-cache`, `docker compose up -d`).

```text
netbox-service-canvas==0.13.0
```

Full list: [CHANGELOG.md](https://github.com/Jasper-Claus/netbox-service-canvas/blob/main/CHANGELOG.md).

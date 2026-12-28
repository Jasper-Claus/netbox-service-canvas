# Kubernetes

*Which namespaces are affected if this node, or the whole cluster, goes down?*

Works for Kubernetes, OpenShift, k3s, RKE2, Tanzu and the like. NetBox has no model for namespaces, so there are two
ways to document them. Both can be mixed.

## Option 1: only NetBox

1. Create a cluster type *Kubernetes* (or OpenShift, k3s, …) and a cluster of that type.
2. Put the nodes, VMs or devices, into that cluster. Give control plane nodes a role such as *Control Plane*; all other
   nodes count as workers.
3. Create an application per workload or namespace and set its **Cluster**.
4. Put the cluster on a canvas and click **Add missing**: nodes and applications follow.

A VM has only one cluster in NetBox. If your nodes are already in a VMware or Proxmox cluster, pin them to a host or
use option 2.

## Option 2: custom objects

With the [netbox-custom-objects](https://github.com/netboxlabs/netbox-custom-objects) plugin, for example:

| Custom object type | Fields |
|---|---|
| `k8s_cluster` | name |
| `k8s_node` | name, role, *cluster* → `k8s_cluster`, *vm* → virtual machine (or device) |
| `namespace` | name, *cluster* → `k8s_cluster`, optionally *applications* → applications |

The field names do not matter, only what the fields point to. The types show up in the editor's sidebar. Also understood:

- a cluster with fields such as *masters* and *workers* that list VMs or devices, without a node type,
- a cluster that points to its cluster in NetBox, and shares its nodes,
- workloads inside a namespace (deployments, …), and workloads bound to certain nodes.

**Recognised names**: *namespace*; *cluster*, *node*, *workload*, *deployment* or *project* together with a word such as
*k8s*, *kubernetes* or *openshift*; and plain *cluster* or *node* when a recognised type is related to it. Anything else
goes into the settings.

## Settings

```python
PLUGINS_CONFIG = {
    "netbox_service_canvas": {
        # cluster types (slugs) that are Kubernetes; [] turns it off
        "kubernetes_cluster_types": ["kubernetes", "openshift"],
        # roles (slugs) of control plane nodes
        "control_plane_roles": ["control-plane", "master"],
        # custom object types by name; a role that is missing here is guessed, [] turns it off
        "kubernetes_custom_objects": {"cluster": ["k8s_cluster"], "node": ["k8s_node"], "workload": ["namespace"]},
    },
}
```

The lists replace the defaults.

## What the impact analysis says

| Failure | Cluster | Namespaces and applications |
|---|---|---|
| One worker | degraded | degraded (pods move to the other workers) |
| All workers | down | down |
| The cluster | down | down |
| A minority of the control plane (1 of 3, 2 of 5) | degraded | not affected |
| The majority of the control plane | degraded | degraded (they keep running, nothing is rescheduled) |

If no node is a worker, the control plane nodes run the workloads too. A host that fails takes the nodes on it along.
Only nodes on the canvas count, so click **Add missing** first.

## Limits

- Pods, replicas and capacity are not known. The analysis cannot tell whether the remaining nodes have enough room.
- Nothing is read from the Kubernetes API; it uses what is documented in NetBox.
- Namespaces, nodes and clusters cannot be the end of a connection. Use an application for that.

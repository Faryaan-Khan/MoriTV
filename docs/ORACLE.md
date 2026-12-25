# Running MoriTV free on Oracle Cloud

Oracle's Always Free tier has a data center in Johannesburg, about 40 ms from Mauritius. [As of December 2026](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm) it includes 2 Arm cores, 12 GB of memory and 10 TB of outgoing traffic a month.

Know this first:

- Free servers can be out of stock. Oracle then says "Out of host capacity", and you try again later.
- Oracle may take back a server that has been idle for seven days. Keep [backups](DEPLOY.md#back-up-and-restore).
- 10 TB is roughly 5,000 to 10,000 hours of calls. Check the traffic in the instance's metrics now and then.

## 1. Create the server

1. [Sign up](https://www.oracle.com/cloud/free/) and choose **South Africa Central (Johannesburg)** as the home region. Free servers only work in the home region.
2. Create a compute instance with the **Ubuntu** image and the **VM.Standard.A1.Flex** shape, with 2 OCPUs and 12 GB of memory. Give it a public IPv4 address and add your SSH key.
3. Note its public and private IP addresses.

## 2. Open the ports

Oracle has two firewalls, and both must let visitors in.

In the console, add these ingress rules to the security list of the instance's subnet, with source `0.0.0.0/0`:

| Protocol | Destination ports |
| -------- | ----------------- |
| TCP      | 80, 443, 3478     |
| UDP      | 3478, 49160-50159 |

For [group rooms and broadcasts](DEPLOY.md#group-rooms-and-live-broadcasts), also add TCP 7881 and UDP 7882. They need no rule on the server itself.

Then, on the server, before you install Docker:

```sh
sudo iptables -I INPUT -p tcp --dport 3478 -j ACCEPT
sudo iptables -I INPUT -p udp --dport 3478 -j ACCEPT
sudo iptables -I INPUT -p udp --dport 49160:50159 -j ACCEPT
sudo netfilter-persistent save
```

Do not use `ufw`. Oracle warns that it can [stop the server from starting again](https://docs.oracle.com/en-us/iaas/Content/Compute/known-issues.htm).

## 3. Start MoriTV

1. Point your domain at the public IP address with an A record.
2. [Install Docker](https://docs.docker.com/engine/install/ubuntu/).
3. Follow [Running your own server](DEPLOY.md#with-docker-compose). In `.env`, set both `PUBLIC_IP` and `PRIVATE_IP`.

## 4. Check it

- Open the site and look for the padlock.
- Hold a call between two phones on different mobile networks, with Wi-Fi off. If they match but never see each other, check the UDP ports and `PRIVATE_IP`.

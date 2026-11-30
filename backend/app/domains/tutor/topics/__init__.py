"""Topic pack registry."""

from app.contracts.curriculum import TopicDetail
from app.domains.tutor.topics.base import TopicPack
from app.domains.tutor.topics.generic import GenericPack
from app.domains.tutor.topics.sle import TOPIC_ID as SLE_TOPIC_ID
from app.domains.tutor.topics.sle import SimultaneousEquationsPack

_PACKS = {SLE_TOPIC_ID: SimultaneousEquationsPack()}


def pack_for(topic: TopicDetail) -> TopicPack:
    return _PACKS.get(topic.topic_id) or GenericPack(topic)
